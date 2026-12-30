import {
  langList,
  normalizeLangCode,
  isSameLanguage,
  isRtl,
  getRtlDir,
} from "../src/util/lang.js";

test("normalizeLangCode maps browser and engine codes to the list", () => {
  const cases = {
    nb: "no", "nb-NO": "no", tl: "fil", he: "iw", "he-IL": "iw", jv: "jw",
    zh: "zh-CN", "zh-Hans": "zh-CN", "zh-Hans-HK": "zh-CN", "zh-SG": "zh-CN",
    "zh-Hant": "zh-TW", "zh-HK": "zh-TW", "zh-MO": "zh-TW", zh_TW: "zh-TW",
    "cmn-Hant-TW": "zh-TW", "yue-Hant-HK": "yue",
    "pt-br": "pt-BR", "pt-AO": "pt", "en-US": "en", "fr-CA": "fr-CA",
    "sr-Latn-RS": "sr-Latn", "pa-Arab-PK": "pa-Arab", "mn-Cyrl": "mn",
    auto: "auto", "": "", xx: "xx",
  };
  for (const [code, expected] of Object.entries(cases)) {
    expect([code, normalizeLangCode(code)]).toEqual([code, expected]);
  }
  expect(normalizeLangCode(undefined)).toBeUndefined();
  for (const code of Object.values(langList)) {
    expect(normalizeLangCode(code)).toBe(code);
  }
});

test("isSameLanguage compares chinese by script", () => {
  expect(isSameLanguage("zh-Hans", "zh-CN")).toBe(true);
  expect(isSameLanguage("zh-Hant-HK", "zh-TW")).toBe(true);
  expect(isSameLanguage("zh-Hans", "zh-TW")).toBe(false);
  expect(isSameLanguage("zh-CN", "zh-TW")).toBe(false);
});

test("rtl follows the script", () => {
  for (const code of ["ar", "ar-EG", "he", "iw", "fa-AF", "ur", "ckb", "ps", "yi", "pa-Arab"]) {
    expect([code, isRtl(code)]).toEqual([code, true]);
  }
  for (const code of ["az", "bm", "doi", "ha", "kk", "ku", "ky", "ml", "so", "su", "tg", "tk", "uz", "yo", "pa", "ms", "auto", undefined]) {
    expect([code, getRtlDir(code)]).toEqual([code, "ltr"]);
  }
});
