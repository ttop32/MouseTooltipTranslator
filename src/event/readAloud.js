// speech requests, and the auto reader that reads the page text by text
import $ from "jquery";
import delay from "delay";
import { getNextExpandedRange } from "/src/event/mouseover";
import {
  showAutoReaderBar,
  updateAutoReaderBar,
  hideAutoReaderBar,
} from "/src/event/autoReaderBar.js";
import {
  bookFusionActiveIframe,
  syncBookFusionActiveIframe,
  getNextBookFusionChapterRange,
} from "/src/event/iframeRelay.js";
import * as util from "/src/util";
import * as dom_util from "/src/util/dom";
import { normalizeLangCode } from "/src/util/lang.js";

var setting;
var view; // what the content script shows for the text being read
export var isAutoReaderRunning = false; // read only for importers (live binding)
var isStopAutoReaderOn = false;
// arrow-key navigation for the read-aloud (#180): a trail of read ranges + a
// pending jump requested by the arrow keys.
var autoReaderHistory = [];
var autoReaderPos = -1;
var autoReaderPending = null; // "next" | "prev" | null
var autoReaderRange = null; // range being read
var autoReaderLangs = []; // languages being spoken, for the speed control
var autoReaderDone = null; // resolves when the running read-aloud has ended
var autoReaderStartId = 0;
var autoReaderScrollTime = 400;
var autoReaderMaxLength = 5000; // a tooltip is limited to 1000 chars, reading is not

export function initReadAloud(currentSetting, currentView) {
  setting = currentSetting;
  view = currentView;
}

// true when the speech needs the translated text
export function readsTranslatedText(isTtsSwap) {
  var voiceTarget = setting["voiceTarget"];
  return (
    voiceTarget == "sourcetarget" ||
    voiceTarget == "targetsource" ||
    (isTtsSwap ? voiceTarget == "source" : voiceTarget == "target")
  );
}

// language to read the original text in, without depending on the translator
export async function getReadingLang(text, translation) {
  if (setting["translateSource"] != "auto") {
    return setting["translateSource"];
  }
  // the translator knows best, so give it a moment. The browser guesses short
  // latin words wrong ("hello" -> sr): wait longer, then trust the page language.
  var isShortLatin =
    text.length < 20 && /^[\p{Script=Latin}\P{L}]+$/u.test(text);
  var translated = await Promise.race([
    translation,
    delay(isShortLatin ? 1000 : 300),
  ]);
  if (translated?.sourceLang && !translated.isBroken) {
    return translated.sourceLang;
  }
  if (isShortLatin && document.documentElement.lang) {
    return normalizeLangCode(document.documentElement.lang);
  }
  var lang = await util.detectLangBrowser(text);
  return lang && lang != "und" ? normalizeLangCode(lang) : "auto";
}

export async function handleTTS(
  text,
  sourceLang,
  targetText,
  targetLang,
  timestamp,
  noInterrupt,
  isTtsSwap,
  voiceTarget
) {
  //kill auto reader if tts is on
  util.requestKillAutoReaderTabs(true);
  if (isAutoReaderRunning) {
    // its stop would also cancel a speech requested before it
    await killAutoReader();
    timestamp = Date.now();
  }
  await delay(50);
  //tts
  callTTS(
    text,
    sourceLang,
    targetText,
    targetLang,
    timestamp,
    noInterrupt,
    isTtsSwap,
    voiceTarget
  );
}

// apply the user's "from=>to" lines to text before speaking it (#369)
function applyTtsReplace(text) {
  var rules = String(setting["ttsReplaceList"] || "").split(/\r?\n/);
  for (var rule of rules) {
    var i = rule.indexOf("=>");
    if (i > 0 && text) {
      text = text.split(rule.slice(0, i)).join(rule.slice(i + 2));
    }
  }
  return text;
}

async function callTTS(
  text,
  sourceLang,
  targetText,
  targetLang,
  timestamp,
  noInterrupt,
  isTtsSwap,
  voiceTarget
) {
  text = applyTtsReplace(text);
  targetText = applyTtsReplace(targetText);
  if (voiceTarget) {
    await util.sendMessage({
      type: "tts",
      data: {
        sourceText: text,
        sourceLang,
        targetText,
        targetLang,
        voiceTarget,
        timestamp: timestamp + 100,
        noInterrupt,
      },
    });
    return;
  }
  if (isTtsSwap) {
    await util.requestTTS(
      targetText,
      targetLang,
      text,
      sourceLang,
      timestamp + 100,
      noInterrupt
    );
    return;
  }
  await util.requestTTS(
    text,
    sourceLang,
    targetText,
    targetLang,
    timestamp + 100,
    noInterrupt
  );
}

export async function startAutoReader(isTtsSwap) {
  var startId = ++autoReaderStartId;
  util.clearSelection();
  util.requestKillAutoReaderTabs();
  await killAutoReader();
  resetAutoReaderNav(); // fresh read -> fresh arrow-key history (#180)
  var mouseoverRange = await view.getHoveredRange();
  if (startId != autoReaderStartId) {
    return; // pressed again meanwhile
  }
  if (setting["showAutoReaderTranslation"] != "true") {
    view.hideTooltip();
  }
  autoReaderDone = processAutoReader(mouseoverRange, isTtsSwap);
}

// arrow-key control while the read-aloud runs (#180):
//   left/right = previous/next paragraph, up/down = speed +/-
export function handleAutoReaderKey(e) {
  if (
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.shiftKey ||
    dom_util.getFocusedWritingBox()
  ) {
    return false;
  }
  if (e.code == "ArrowLeft" || e.code == "ArrowRight") {
    autoReaderPending = e.code == "ArrowRight" ? "next" : "prev";
    // force-stop the current sentence (auto-reader TTS runs with noInterrupt) so
    // the loop's awaited callTTS resolves and advances to the chosen range.
    util.requestStopTTS(Date.now(), true);
    e.preventDefault();
    return true;
  }
  if (e.code == "ArrowUp" || e.code == "ArrowDown") {
    adjustAutoReaderSpeed(e.code == "ArrowUp" ? 0.1 : -0.1);
    e.preventDefault();
    return true;
  }
  return false;
}

export async function pauseResumeReading() {
  var isPaused = await util.requestPauseResumeTTS();
  updateAutoReaderBar({ isPaused: Boolean(isPaused) });
}

// setting keys of the speed in effect for the languages being read
function getAutoReaderRateKeys() {
  var langs = autoReaderLangs.length
    ? autoReaderLangs
    : [setting["translateTarget"]];
  var keys = langs.map((lang) => {
    var code = String(lang);
    return (
      [code, normalizeLangCode(code), code.split("-")[0]]
        .map((name) => "ttsRate_" + name)
        .find((key) => setting[key] && setting[key] !== "default") || "voiceRate"
    );
  });
  return [...new Set(keys)];
}

// adjust the read-aloud speed (applies from the next paragraph). Changes whichever
// rate setting is actually in effect for the language being read, then persists it
// so the background TTS picks it up.
function adjustAutoReaderSpeed(delta) {
  var rate = getEffectiveAutoReaderRate();
  var keys = getAutoReaderRateKeys();
  // the speed of one language goes up to 3.0, the common one up to 2.0
  var maxRate = keys.includes("voiceRate") ? 2.0 : 3.0;
  rate = Math.min(maxRate, Math.max(0.5, Math.round((rate + delta) * 10) / 10));
  for (var key of keys) {
    setting[key] = rate.toFixed(1);
  }
  setting.save?.();
  updateAutoReaderBar({ rate });
}

function getEffectiveAutoReaderRate() {
  return Number(setting[getAutoReaderRateKeys()[0]]) || 1.0;
}

function resetAutoReaderNav() {
  autoReaderHistory = [];
  autoReaderPos = -1;
  autoReaderPending = null;
}

function recordAutoReaderHistory(range) {
  // skip when re-entering a range we jumped to (already at this position)
  if (autoReaderHistory[autoReaderPos] === range) {
    return;
  }
  autoReaderHistory = autoReaderHistory.slice(0, autoReaderPos + 1);
  autoReaderHistory.push(range);
  autoReaderPos = autoReaderHistory.length - 1;
  if (autoReaderHistory.length > 300) {
    autoReaderHistory.shift();
    autoReaderPos -= 1;
  }
}

// decide the next range after a sentence finishes: honor a pending arrow jump
// (prev/next through history), otherwise advance forward normally.
function getAutoReaderNextRange(forwardRange) {
  var pending = autoReaderPending;
  autoReaderPending = null;
  if (pending === "prev" && autoReaderPos > 0) {
    autoReaderPos -= 1;
    return autoReaderHistory[autoReaderPos];
  }
  if (pending === "next" && autoReaderPos < autoReaderHistory.length - 1) {
    autoReaderPos += 1;
    return autoReaderHistory[autoReaderPos];
  }
  return forwardRange;
}

async function processAutoReader(stagedRange, isTtsSwap) {
  isAutoReaderRunning = true;
  var failCount = 0;
  try {
    while (stagedRange && !isStopAutoReaderOn) {
      var { nextRange, speechTime } = await readAutoReaderRange(
        stagedRange,
        isTtsSwap
      );
      // speech that ends at once has failed; don't race through the page
      var isFailed = speechTime < 150 && !autoReaderPending;
      failCount = isFailed ? failCount + 1 : 0;
      if (failCount >= 3) {
        break;
      }
      stagedRange = getAutoReaderNextRange(nextRange);
    }
  } catch (error) {
    console.log(error);
  }
  isStopAutoReaderOn = false;
  isAutoReaderRunning = false;
  autoReaderRange = null;
  view.hideTooltip();
  hideAutoReaderBar();
  resetAutoReaderNav(); // clear arrow-key history when reading stops (#180)
}

async function readAutoReaderRange(stagedRange, isTtsSwap) {
  syncBookFusionActiveIframe(stagedRange);
  autoReaderRange = stagedRange;
  recordAutoReaderHistory(stagedRange);
  showAutoReaderBar(
    {
      onPrev: () => {
        autoReaderPending = "prev";
        util.requestStopTTS(Date.now(), true);
      },
      onNext: () => {
        autoReaderPending = "next";
        util.requestStopTTS(Date.now(), true);
      },
      onPauseResume: pauseResumeReading,
      onSpeedDelta: (delta) => {
        adjustAutoReaderSpeed(delta);
      },
      onStop: () => {
        killAutoReader();
      },
    },
    {
      rate: getEffectiveAutoReaderRate(),
      positionText: `#${autoReaderPos + 1}`,
      isPaused: false,
    }
  );
  var text = util.extractTextFromRange(stagedRange, autoReaderMaxLength);
  var isSourceTts = !readsTranslatedText(isTtsSwap);
  var needsTranslation = shouldTranslateAutoReader(isTtsSwap);
  var requestTranslation = () =>
    util.requestTranslate(
      text,
      setting["translateSource"],
      setting["translateTarget"],
      setting["translateReverseTarget"]
    );
  var translation = needsTranslation && text ? requestTranslation() : null;

  scrollAutoReader(stagedRange);
  setTimeout(() => {
    if (autoReaderRange === stagedRange) {
      view.highlightText(stagedRange, true);
    }
  }, autoReaderScrollTime);
  if (setting["showAutoReaderTranslation"] == "true") {
    showAutoReaderTooltip(stagedRange, translation);
  }

  var getNextRange = () =>
    getNextExpandedRange(stagedRange, setting["mouseoverTextType"]) ||
    getNextBookFusionChapterRange(stagedRange, setting["mouseoverTextType"]);
  var nextRange = getNextRange();
  preloadNextTranslation(nextRange, needsTranslation);
  if (!text) {
    return { nextRange };
  }

  var translatedData = isSourceTts ? null : await translation;
  var voiceTarget;
  if (!translatedData?.targetText || translatedData.isBroken) {
    // no usable translation: the original text can still be read (#391)
    var lang = await getReadingLang(text, translation);
    translatedData = { targetText: text, sourceLang: lang, targetLang: lang };
    voiceTarget = "source";
  }
  var { targetText, sourceLang, targetLang } = translatedData;
  autoReaderLangs = getSpokenLangs(sourceLang, targetLang, isTtsSwap);
  updateAutoReaderBar({ rate: getEffectiveAutoReaderRate() });
  if (isStopAutoReaderOn || autoReaderPending) {
    return { nextRange };
  }
  var startTime = Date.now();
  await callTTS(
    text,
    sourceLang,
    targetText,
    targetLang,
    startTime,
    true,
    isTtsSwap,
    voiceTarget
  );
  // the next text may have been added while reading (pdf pages render lazily)
  return {
    nextRange: nextRange || getNextRange(),
    speechTime: Date.now() - startTime,
  };
}

async function showAutoReaderTooltip(range, translation) {
  var { targetText, targetLang, isBroken } = (await translation) || {};
  if (autoReaderRange !== range) {
    return;
  }
  if (targetText && !isBroken) {
    view.showTranslation(targetText, targetLang);
  } else {
    view.hideTooltip(true);
  }
}

function getSpokenLangs(sourceLang, targetLang, isTtsSwap) {
  var voiceTarget = setting["voiceTarget"];
  if (/source.*target|target.*source/.test(voiceTarget)) {
    return [sourceLang, targetLang];
  }
  return [readsTranslatedText(isTtsSwap) ? targetLang : sourceLang];
}

function shouldTranslateAutoReader(isTtsSwap) {
  return (
    setting["showAutoReaderTranslation"] == "true" ||
    readsTranslatedText(isTtsSwap)
  );
}

async function preloadNextTranslation(stagedRange, shouldTranslate) {
  if (!stagedRange || !shouldTranslate) {
    return;
  }
  await delay(700);
  if (!isAutoReaderRunning) {
    return;
  }
  var text = util.extractTextFromRange(stagedRange, autoReaderMaxLength);
  if (!text) {
    return;
  }
  util.requestTranslate(
    text,
    setting["translateSource"],
    setting["translateTarget"],
    setting["translateReverseTarget"]
  );
}

function scrollAutoReader(range) {
  var rect = range.getBoundingClientRect();
  if (util.isBookFusion()) {
    if (!bookFusionActiveIframe) return;
    var bfRect = bookFusionActiveIframe.getBoundingClientRect();
    var bfScaleY = bfRect.height / (bookFusionActiveIframe.offsetHeight || 1);
    var bfScrollTop = window.scrollY + bfRect.top + rect.top * bfScaleY - window.innerHeight / 2;
    $("body,html").stop(true).animate({ scrollTop: bfScrollTop }, autoReaderScrollTime);
    return;
  }
  const scrollContainer = util.isPDFViewer()
    ? $("#viewerContainer")
    : $("body,html");
  const scrollTopValue = util.isPDFViewer()
    ? $("#viewerContainer").scrollTop() +
      rect.top -
      $("#viewerContainer").height() / 2
    : window.scrollY + rect.top - window.innerHeight / 2;

  scrollContainer.stop(true).animate({ scrollTop: scrollTopValue }, autoReaderScrollTime);
}

export async function killAutoReader() {
  if (!isAutoReaderRunning) {
    return;
  }
  if (!isStopAutoReaderOn) {
    isStopAutoReaderOn = true;
    util.requestStopTTS(Date.now(), true);
  }
  await autoReaderDone;
}

// for unloading: no time to wait for the running paragraph
export function abortAutoReader() {
  if (isAutoReaderRunning) {
    isStopAutoReaderOn = true;
    hideAutoReaderBar();
  }
}
