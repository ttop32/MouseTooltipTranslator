import translator from "/src/translator/index.js";
import wiktionary from "/src/translator/wiktionary.js";
import * as util from "/src/util";
import { isSameLanguage, isRedundantTranslation } from "/src/util/lang.js";

var fallbackEngineActList = [
  "google",
  "bing",
  "baidu",
  "papago",
  "deepl",
  "yandex",
  "googleGTX",
  "googleV2",
  "googleWeb",
  "googleWebImage",
];
var fallbackEngineCrashTime = {};
var fallbackEngineCrashCount = {};
var fallbackWaitTime = 1000 * 60 * 60; // 1 hour
var fallbackEngineSwapList = ["google", "bing", "baidu"];
// these only know words, so failing on a sentence says nothing about the next text
var dictionaryEngines = ["googleWeb", "googleWebImage"];

// A failure is usually about ONE language pair, not the whole engine: deepl
// rejects pt-BR/pt-PT (it only knows PT) and yandex rejects pt-PT, while both
// keep working for every other language. Blaming the engine there benched it
// for an hour across all languages and silently served another engine, so the
// cooldown is remembered per engine+language pair first. The engine itself is
// only benched once it has failed on more than one pair, which is what a real
// outage looks like.
var fallbackPairCrashTime = {};
var fallbackPairCrashCount = {};
var fallbackEngineFailedPairs = {};

function getPairKey(engine, sourceLang, targetLang) {
  return `${engine}|${sourceLang}|${targetLang}`;
}

var setting = {};

export async function translate(
  { text, sourceLang, targetLang, reverseLang, engine },
  currentSetting
) {
  setting = currentSetting || setting;
  var engine = engine || setting["translatorVendor"];
  if (!text?.trim()) {
    return { targetText: "", transliteration: "", sourceLang, targetLang };
  }
  var response = await translateWithFallbackEngine(
    text,
    sourceLang,
    targetLang,
    engine
  );

  response = await translateSameLangInReverse({
    response,
    text,
    targetLang,
    reverseLang,
    engine,
  });

  response = await applyWiktionaryDict(response, text);

  response = wrappingFailTranslateResult(
    response,
    engine,
    sourceLang,
    targetLang,
    text
  );

  return response;
}

// When the dictionary source is set to Wiktionary, replace the translator's
// dict with Wiktionary definitions for the hovered word (#149).
async function applyWiktionaryDict(response, text) {
  if (
    !response ||
    setting["tooltipWordDictionary"] !== "true" ||
    setting["tooltipWordDictionarySource"] !== "wiktionary"
  ) {
    return response;
  }
  const dict = await wiktionary.getDict(text, response.sourceLang);
  return dict ? { ...response, dict } : response;
}

async function translateSameLangInReverse({
  response,
  text,
  targetLang,
  reverseLang,
  engine,
}) {
  if (
    isRedundantTranslation(
      text,
      response?.targetText,
      response?.sourceLang,
      targetLang
    ) &&
    reverseLang &&
    reverseLang != "null" &&
    !isSameLanguage(reverseLang, targetLang) &&
    reverseLang != targetLang
  ) {
    const reversed = await translateWithFallbackEngine(
      text,
      response.sourceLang,
      reverseLang,
      engine
    );
    response = reversed || response;
  }
  return response;
}

function wrappingFailTranslateResult(
  response,
  engine,
  sourceLang,
  targetLang,
  text = ""
) {
  const reason = translator[engine]?.lastError;
  return (
    response || {
      targetText: `${engine} is broken${reason ? ` (${reason})` : ""}`,
      transliteration: "",
      sourceLang,
      targetLang,
      isBroken: true,
      text,
    }
  );
}

async function translateWithFallbackEngine(
  text,
  sourceLang,
  targetLang,
  engine
) {
  const isFallbackEnabled =
    setting["fallbackTranslatorEngine"] === "true" &&
    fallbackEngineActList.includes(engine);
  if (!isFallbackEnabled) {
    return await requestEngine(text, sourceLang, targetLang, engine);
  }

  const engines = [
    engine,
    ...fallbackEngineSwapList.filter((swapEngine) => swapEngine !== engine),
  ];
  const pairKeyOf = (e) => getPairKey(e, sourceLang, targetLang);
  let candidates = engines.filter(
    (e) =>
      !(fallbackEngineCrashTime[e] > Date.now()) &&
      !(fallbackPairCrashTime[pairKeyOf(e)] > Date.now())
  );
  // everything benched at once is an outage on our side (offline, wake from
  // sleep), so forget it and ask again instead of staying broken for hours
  if (candidates.length === 0) {
    engines.forEach((e) => clearFailure(e, pairKeyOf(e)));
    candidates = engines;
  }

  for (const candidate of candidates) {
    const translateResult = await requestEngine(
      text,
      sourceLang,
      targetLang,
      candidate
    );
    if (translateResult) {
      clearFailure(candidate, pairKeyOf(candidate));
      return translateResult;
    }
    if (!dictionaryEngines.includes(candidate)) {
      recordFailure(candidate, pairKeyOf(candidate));
    }
  }
  return null;
}

function recordFailure(engine, pairKey) {
  // bench this language pair first
  fallbackPairCrashCount[pairKey] = (fallbackPairCrashCount[pairKey] ?? 0) + 1;
  fallbackPairCrashTime[pairKey] =
    Date.now() + fallbackWaitTime * fallbackPairCrashCount[pairKey];

  // bench the engine only when it fails on more than one language pair
  fallbackEngineFailedPairs[engine] ??= new Set();
  fallbackEngineFailedPairs[engine].add(pairKey);
  if (fallbackEngineFailedPairs[engine].size > 1) {
    fallbackEngineCrashCount[engine] = (fallbackEngineCrashCount[engine] ?? 0) + 1;
    fallbackEngineCrashTime[engine] =
      Date.now() + fallbackWaitTime * fallbackEngineCrashCount[engine];
  }
}

function clearFailure(engine, pairKey) {
  fallbackPairCrashCount[pairKey] = 0;
  fallbackPairCrashTime[pairKey] = 0;
  fallbackEngineCrashCount[engine] = 0;
  fallbackEngineCrashTime[engine] = 0;
  fallbackEngineFailedPairs[engine]?.delete(pairKey);
}

async function requestEngine(text, sourceLang, targetLang, engine) {
  // the llm answer depends on which model was asked, so it is part of the cache key
  const variant =
    engine === "localLlm"
      ? [setting["llmApiEndpoint"], setting["llmModel"]]
      : undefined;
  return await getTranslateCached(text, sourceLang, targetLang, engine, variant);
}

const getTranslateCached = util.cacheFn(getTranslate);

async function getTranslate(text, sourceLang, targetLang, engine) {
  return await translator[engine]?.translate(text, sourceLang, targetLang, setting);
}
