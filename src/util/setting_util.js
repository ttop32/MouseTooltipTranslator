import { Setting } from "./setting.js";
import { defaultData, migrateSettingData } from "./setting_default.js";
import { parse } from "bcp-47";

import {
  bingTtsVoiceList,
  googleTranslateTtsLangList,
  normalizeLangCode,
} from "/src/util/lang.js";
import TextUtil from "/src/util/text_util.js";
var browser;
try {
  browser = require("webextension-polyfill");
} catch (error) {}

// import SettingUtil from "/src/util/setting_util.js";

export default class SettingUtil {
  static async loadSetting(settingUpdateCallbackFn) {
    const settingDefault = await this.getDefaultDataAll();
    return Setting.loadSetting(
      settingDefault,
      settingUpdateCallbackFn,
      migrateSettingData
    );
  }

  static async getDefaultDataAll() {
    let defaultList = TextUtil.copyJson(defaultData);
    defaultList["translateTarget"] = this.getDefaultLang();
    defaultList = TextUtil.concatJson(
      defaultList,
      await this.getDefaultVoice()
    );
    return defaultList;
  }

  static getDefaultLang() {
    return this.parseLocaleLang(navigator.language);
  }

  static parseLocaleLang(localeLang) {
    const locale = String(localeLang || "en").replace(/_/g, "-");
    const lang = parse(locale).language || locale;
    return normalizeLangCode(lang === "zh" ? locale : lang);
  }

  // zh-HK voices speak cantonese; dialects (zh-CN-liaoning) stay on their own
  static getVoiceLang(localeLang) {
    if (/^(zh[-_](hk|mo)|yue)\b/i.test(localeLang)) {
      return "yue";
    }
    return /^zh-\w+-\w+/.test(localeLang)
      ? localeLang
      : this.parseLocaleLang(localeLang);
  }

  static async getDefaultVoice() {
    const defaultVoice = {};
    const voiceList = await this.getAllVoiceList();
    for (const key in voiceList) {
      defaultVoice[`ttsVoice_${key}`] = voiceList[key][0];
    }
    return defaultVoice;
  }

  static async getAllVoiceList() {
    const browserVoices = await this.getBrowserTtsVoiceList();
    const bingVoices = this.getBingTtsVoiceList();
    const googleTranslateVoices = this.getGoogleTranslateTtsVoiceList();
    let voiceList = this.concatVoice(browserVoices, bingVoices);
    voiceList = this.concatVoice(voiceList, googleTranslateVoices);
    return TextUtil.sortJsonByKey(voiceList);
  }

  static getBrowserTtsVoiceList() {
    return new Promise(async (resolve) => {
      const voiceList = {};
      try {
        const voices = await browser?.tts?.getVoices();
        const filtered = voices?.filter(
            (e) => e.remote != null && e.lang != null && e.voiceName != null
          )
          .sort((x, y) => y.remote - x.remote);
        if (!filtered) {
          console.log("No browser tts voice");
          resolve(voiceList);
          return;
        }
        for (const item of filtered) {
          const lang = this.getVoiceLang(item.lang);
          voiceList[lang] = voiceList[lang] || [];
          voiceList[lang].push(item.voiceName);
        }
      } catch (err) {
        console.log(err);
      }
      resolve(voiceList);
    });
  }

  static getBingTtsVoiceList() {
    const bingTaggedVoiceList = {};
    for (const key in bingTtsVoiceList) {
      const voiceList = bingTtsVoiceList[key].map(
        (voiceName) => `BingTTS_${voiceName}`
      );
      bingTaggedVoiceList[this.getVoiceLang(key)] = voiceList;
    }
    return bingTaggedVoiceList;
  }

  static getGoogleTranslateTtsVoiceList() {
    const voiceList = {};
    for (const lang of googleTranslateTtsLangList) {
      voiceList[this.getVoiceLang(lang)] = [`GoogleTranslateTTS_${lang}`];
    }
    return voiceList;
  }

  static concatVoice(voiceList1, voiceList2) {
    const voiceNewList = { ...voiceList1 };
    for (const key in voiceList2) {
      voiceNewList[key] = voiceNewList[key]
        ? voiceNewList[key].concat(voiceList2[key])
        : voiceList2[key];
    }
    return voiceNewList;
  }

  static async getSpeechTTSVoiceList() {
    if (this.isBacgroundServiceWorker()) {
      return {};
    }
    const voiceList = {};
    const voices = await this.getSpeechVoices();
    const filtered = voices
      .filter((i) => i.lang && i.name)
      .sort((x, y) => y.localService - x.localService);
    for (const item of filtered) {
      const lang = this.getVoiceLang(item.lang);
      voiceList[lang] = voiceList[lang] || [];
      voiceList[lang].push(item.name);
    }
    return voiceList;
  }

  static getSpeechVoices() {
    return new Promise((resolve) => {
      let voices = window.speechSynthesis.getVoices();
      if (voices.length !== 0) {
        resolve(voices);
      } else {
        window.speechSynthesis.addEventListener("voiceschanged", () => {
          voices = window.speechSynthesis.getVoices();
          resolve(voices);
        });
      }
    });
  }

  static isBacgroundServiceWorker() {
    try {
      return !document;
    } catch (error) {
      return true;
    }
  }

  // sync on/off is a per-device choice, so a backup never switches it
  static async importSetting(setting, settingData) {
    if (!settingData || typeof settingData !== "object") {
      return false;
    }
    const data = TextUtil.copyJson(settingData);
    if (data.historyRecordActions) {
      // the migration rewrites the groups, so start from the user's own
      data.wordGroups ??= TextUtil.copyJson(setting.wordGroups);
    }
    migrateSettingData(data);
    const defaultList = await this.getDefaultDataAll();
    const accepted = {};
    for (const key in data) {
      if (this.isImportable(key, data[key], defaultList[key])) {
        accepted[key] = data[key];
      }
    }
    if (!Object.keys(accepted).length) {
      return false;
    }
    if (accepted.historyList) {
      accepted.historyList = accepted.historyList.filter(
        (item) => item?.sourceText
      );
    }
    setting.loadData(accepted);
    await setting.save();
    return true;
  }

  static isImportable(key, value, defaultValue) {
    if (value == null || ["syncSetting", "syncPendingKeys"].includes(key)) {
      return false;
    }
    if (/^tts(Voice|Rate)_/.test(key)) {
      return typeof value === "string";
    }
    if (defaultValue == null) {
      return false;
    }
    if (typeof defaultValue === "object") {
      return (
        typeof value === "object" &&
        Array.isArray(value) === Array.isArray(defaultValue)
      );
    }
    return typeof value !== "object";
  }

  static exportSetting(setting) {
    const settingData = TextUtil.copyJson(setting.getPersistData());
    delete settingData.syncPendingKeys;
    return settingData;
  }
}
