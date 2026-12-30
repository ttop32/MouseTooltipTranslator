import BaseTranslator from "./baseTranslator";
import ky from "ky";

var papagoLangCode = {
  ar: "ar",
  en: "en",
  fa: "fa",
  fr: "fr",
  de: "de",
  hi: "hi",
  id: "id",
  it: "it",
  ja: "ja",
  ko: "ko",
  my: "mm",
  pt: "pt",
  "pt-BR": "pt",
  ru: "ru",
  es: "es",
  th: "th",
  vi: "vi",
  "zh-CN": "zh-CN",
  "zh-TW": "zh-TW",
};
var urlTranslate = "https://papago.naver.com/api/text/translation";

export default class papago extends BaseTranslator {
  static langCodeJson = papagoLangCode;

  static async requestTranslate(text, sourceLang, targetLang) {
    return await ky
      .post(urlTranslate, {
        body: new URLSearchParams({
          source: sourceLang,
          target: targetLang,
          text,
          dict: "false",
          useGlossary: "false",
          honorific: "false",
        }),
      })
      .json();
  }

  static async wrapResponse(res, text, sourceLang, targetLang) {
    return {
      targetText: res["translatedText"],
      detectedLang: res["srcLangType"],
      transliteration: "",
    };
  }
}
