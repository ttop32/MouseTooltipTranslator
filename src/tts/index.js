import browser from "webextension-polyfill";
import * as util from "/src/util";

import TextUtil from "/src/util/text_util.js";
import tts_engine from "/src/tts/tts_engine.js";
import { normalizeLangCode } from "/src/util/lang.js";

// the voice list and langList name some languages differently
const VOICE_LANG_ALIAS = {
  fil: "tl",
  tl: "fil",
  no: "nb",
  nb: "no",
  iw: "he",
  he: "iw",
  jw: "jv",
  jv: "jw",
};

export default class TTS {
  static stopTtsTimestamp = 0;
  static noInterrupt = false;
  static isPaused = false; // #124 pause/resume state (owned by background)

  // #124: toggle pause/resume. Covers all 3 engines — chrome.tts (BrowserTTS,
  // background), and the offscreen HTML <audio> (Bing/Google) + speechSynthesis
  // (SpeechTTS). Position is preserved by each engine's native pause/resume.
  static async pauseResume() {
    this.isPaused = !this.isPaused;
    if (this.isPaused) {
      browser?.tts?.pause?.();
      await util.requestPauseResumeTtsOffscreen("pause");
    } else {
      browser?.tts?.resume?.();
      await util.requestPauseResumeTtsOffscreen("resume");
    }
  }

  static async playTtsQueue({
    sourceText,
    sourceLang,
    targetText,
    targetLang,
    voiceTarget,
    voiceRepeat,
    timestamp,
    noInterrupt,
    setting,
  }) {
    if (Number(timestamp) < this.stopTtsTimestamp) {
      return;
    }
    this.noInterrupt = noInterrupt;
    await this.stopTTS(timestamp, true);
    this.isPaused = false; // a fresh play cancels any leftover pause state (#124)
    var ttsTarget = voiceTarget || setting["voiceTarget"];
    var ttsRepeat = voiceRepeat || setting["voiceRepeat"];

    for (var i = 0; i < Number(ttsRepeat); i++) {
      if (ttsTarget == "source") {
        await this.playTts(sourceText, sourceLang, timestamp, setting);
      } else if (ttsTarget == "target") {
        await this.playTts(targetText, targetLang, timestamp, setting);
      } else if (ttsTarget == "sourcetarget") {
        await this.playTts(sourceText, sourceLang, timestamp, setting);
        await this.playTts(targetText, targetLang, timestamp, setting);
      } else if (ttsTarget == "targetsource") {
        await this.playTts(targetText, targetLang, timestamp, setting);
        await this.playTts(sourceText, sourceLang, timestamp, setting);
      }
    }
  }

  static async playTts(text, lang, timestamp, setting) {
    if (Number(timestamp) < this.stopTtsTimestamp) {
      return;
    }
    text = TextUtil.filterSpeechText(
      text,
      setting?.["voiceSkipParenthesis"] == "true"
    );
    if (!text) {
      return;
    }
    lang = await this.getSpeechLang(text, lang);
    var volume = Number(setting["voiceVolume"]);
    var rate = Number(setting["voiceRate"]);
    // per-language read-aloud speed override (#195, #210): if the user set a
    // speed for this specific language, it wins over the global rate.
    var langKeys = this.getLangKeys(lang);
    var langRate = langKeys
      .map((key) => setting?.["ttsRate_" + key])
      .find((value) => value != null && value !== "default");
    if (langRate != null) {
      rate = Number(langRate);
    }
    var voiceFullName = langKeys
      .map((key) => setting?.["ttsVoice_" + key])
      .find((value) => value);
    var isExternalTts = /^(BingTTS|GoogleTranslateTTS).*/.test(voiceFullName);
    var voice = isExternalTts ? voiceFullName.split("_")[1] : voiceFullName;
    var engine = isExternalTts ? voiceFullName.split("_")[0] : "BrowserTTS";

    if (setting?.["useNeuralTts"] === "true" && setting?.["neuralTtsEndpoint"]) {
      try {
        await tts_engine.NeuralTTS.playTTSEngine(
          text,
          setting["neuralTtsVoice"],
          lang,
          rate,
          volume,
          timestamp,
          setting
        );
        return;
      } catch (err) {
        console.warn("[NeuralTTS] Falling back to standard TTS:", err);
        if (Number(timestamp) < this.stopTtsTimestamp) {
          return; // stopped while the server was failing
        }
      }
    }

    try {
      await tts_engine[engine].playTTSEngine(
        text,
        voice,
        lang,
        rate,
        volume,
        timestamp
      );
    } catch (error) {
      console.log(error);
      if (
        engine == "BrowserTTS" ||
        Number(timestamp) < this.stopTtsTimestamp
      ) {
        return;
      }
      await tts_engine.BrowserTTS.playTTSEngine(
        error.remainingText || text,
        undefined,
        lang,
        rate,
        volume,
        timestamp
      );
    }
  }

  // a failed translation reports "auto", which no voice understands
  static async getSpeechLang(text, lang) {
    if (lang && lang != "auto") {
      return lang;
    }
    try {
      lang = await util.detectLangBrowser(text);
    } catch (error) {
      console.log(error);
    }
    return lang && lang != "auto" && lang != "und"
      ? normalizeLangCode(lang)
      : undefined;
  }

  // exact code first, then its other names, then the base language
  static getLangKeys(lang) {
    if (!lang) {
      return [];
    }
    var keys = [lang, normalizeLangCode(lang), lang.split("-")[0]];
    return [
      ...new Set(keys.flatMap((key) => [key, VOICE_LANG_ALIAS[key] || key])),
    ];
  }

  static async stopTTS(timestamp = Date.now(), force = false) {
    if (this.noInterrupt && !force) {
      return;
    }

    timestamp = Number(timestamp);
    if (timestamp < this.stopTtsTimestamp) {
      return;
    }
    this.stopTtsTimestamp = timestamp;
    this.isPaused = false; // a stop clears pause state (#124)
    browser?.tts?.stop(); //remove prev voice
    await util.requestStopTtsOffscreen(timestamp);
  }
}
