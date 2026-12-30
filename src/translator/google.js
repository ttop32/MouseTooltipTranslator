import ky from "ky";
import BaseTranslator from "./baseTranslator";

var apiUrl = "https://translate.googleapis.com/translate_a/single";
var maxUrlLength = 8000; // google answers 400 to longer urls
var retry = { maxRetryAfter: 3000 };

export default class google extends BaseTranslator {
  static async requestTranslate(text, sourceLang, targetLang) {
    var params =
      new URLSearchParams({
        client: "gtx",
        q: text,
        sl: sourceLang,
        tl: targetLang,
        dj: 1,
        hl: targetLang,
      }).toString() + "&dt=rm&dt=bd&dt=t";

    if (params.length > maxUrlLength) {
      return await ky
        .post(apiUrl, { body: new URLSearchParams(params) })
        .json();
    }
    return await ky(`${apiUrl}?${params}`, { retry }).json();
  }
  static async wrapResponse(res, text, sourceLang, targetLang) {
    // Google returns each sentence with its own trailing space (and "\n" for
    // line breaks) already baked in, so join with "" — joining with " " doubles
    // the space between every sentence (#review: double space in textarea translate).
    var targetText = res.sentences
      ?.map((sentence) => sentence.trans)
      .filter((trans) => trans)
      .join("");
    var transliteration = res.sentences
      ?.map((sentence) => sentence.src_translit)
      .filter((translit) => translit)
      .join(" ")
      ?.trim();
    if (targetText) {
      targetText = targetText.replace(/\n /g, "\n");
    }
    if (transliteration) {
      transliteration = transliteration.replace(/\n /g, "\n");
    }

    //slice top 3 dict
    var dict = res.dict
      ?.map(
        (sentence) =>
          `${sentence.pos}: ${sentence.terms.slice(0, 3).join(", ")}`
      )
      .join("\n");
    var detectedLang = res.src;

    return {
      targetText,
      detectedLang,
      transliteration,
      dict,
    };
  }
}
