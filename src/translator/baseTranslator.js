import { normalizeLangCode } from "/src/util/lang.js";

// The reason is shown on the page, so never include the url or response body.
function describeError(error) {
  if (error?.response?.status) return `HTTP ${error.response.status}`;
  if (error?.name === "TimeoutError") return "timeout";
  if (
    error?.name === "NetworkError" ||
    /failed to fetch|networkerror/i.test(error?.message)
  ) {
    return "network error";
  }
  return "";
}

export default class BaseTranslator {
  static langCodeJson = {};
  static langCodeJsonSwapped = {};
  static lastError = "";

  static async translate(text, sourceLang, targetLang, settings) {
    var requestedTargetLang = targetLang;
    try {
      sourceLang = this.encodeLangCode(sourceLang);
      targetLang = this.encodeLangCode(targetLang);
      var response = await this.requestTranslate(
        text,
        sourceLang,
        targetLang,
        settings
      );

      var { targetText, detectedLang, transliteration, dict, imageUrl } =
        await this.wrapResponse(response, text, sourceLang, targetLang);
      if (!targetText) {
        throw new Error("empty translation");
      }
      this.lastError = "";
      return {
        targetText,
        transliteration,
        dict,
        imageUrl,
        sourceLang: normalizeLangCode(this.decodeLangCode(detectedLang)),
        targetLang: requestedTargetLang,
      };
    } catch (error) {
      console.log(error);
      this.lastError = describeError(error);
      return;
    }
  }
  static encodeLangCode(lang) {
    return this.langCodeJson[lang] ? this.langCodeJson[lang] : lang;
  }
  static decodeLangCode(lang) {
    if (this.isEmpty(this.langCodeJsonSwapped)) {
      this.langCodeJsonSwapped = this.invertJson(this.langCodeJson);
    }
    return this.langCodeJsonSwapped[lang]
      ? this.langCodeJsonSwapped[lang]
      : lang;
  }
  static invertJson(jsonData){
    // several codes can share one engine code (fr, fr-FR -> fr): the first one wins
    return Object.fromEntries(
      Object.entries(jsonData)
        .reverse()
        .map(([key, value]) => [value, key])
    );
  }
  static isEmpty(obj) {
    for (var key in obj) {
      if (obj.hasOwnProperty(key)) return false;
    }
    return true;
  }

  static async requestTranslate(text, sourceLang, targetLang, settings) {
    throw new Error("Not implemented");
  }

  static async wrapResponse(res, text, sourceLang, targetLang) {
    throw new Error("Not implemented");
  }
}
