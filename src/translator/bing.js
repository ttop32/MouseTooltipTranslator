import BaseTranslator from "./baseTranslator";
import ky from "ky";


var bingLangCode = {
  auto: "auto-detect",
  af: "af", // Afrikaans
  sq: "sq", // Albanian
  am: "am", // Amharic
  ar: "ar", // Arabic
  hy: "hy", // Armenian
  as: "as", // Assamese
  az: "az", // Azerbaijani
  ba: "ba", // Bashkir
  eu: "eu", // Basque
  bn: "bn", // Bengali
  bho: "bho", // Bhojpuri
  bs: "bs", // Bosnian
  bg: "bg", // Bulgarian
  yue: "yue", // Cantonese
  ca: "ca", // Catalan
  ny: "nya", // Chichewa (Nyanja)
  "zh-CN": "zh-Hans", // Chinese Simplified
  "zh-TW": "zh-Hant", // Chinese Traditional
  hr: "hr", // Croatian
  cs: "cs", // Czech
  da: "da", // Danish
  dv: "dv", // Divehi
  doi: "doi", // Dogri
  nl: "nl", // Dutch
  en: "en", // English
  et: "et", // Estonian
  fj: "fj", // Fijian
  fil: "fil", // Filipino (Tagalog)
  fi: "fi", // Finnish
  fr: "fr", // French
  "fr-FR": "fr", // French (French)
  "fr-CA": "fr-CA", // French (Canadian)
  gl: "gl", // Galician
  lg: "lug", // Ganda (Luganda)
  ka: "ka", // Georgian
  de: "de", // German
  el: "el", // Greek
  gu: "gu", // Gujarati
  ht: "ht", // Haitian Creole
  ha: "ha", // Hausa
  iw: "he", // Hebrew
  hi: "hi", // Hindi
  hmn: "mww", // Hmong
  hu: "hu", // Hungarian
  is: "is", // Icelandic
  ig: "ig", // Igbo
  id: "id", // Indonesian
  ga: "ga", // Irish
  it: "it", // Italian
  ja: "ja", // Japanese
  kn: "kn", // Kannada
  kk: "kk", // Kazakh
  km: "km", // Khmer
  rw: "rw", // Kinyarwanda
  gom: "gom", // Konkani
  ko: "ko", // Korean
  ku: "kmr", // Kurdish (Kurmanji)
  ckb: "ku", // Kurdish (Sorani)
  ky: "ky", // Kyrgyz
  lo: "lo", // Lao
  lv: "lv", // Latvian
  ln: "ln", // Lingala
  lt: "lt", // Lithuanian
  mk: "mk", // Macedonian
  mai: "mai", // Maithili
  mg: "mg", // Malagasy
  ms: "ms", // Malay
  ml: "ml", // Malayalam
  mt: "mt", // Maltese
  mi: "mi", // Maori
  mr: "mr", // Marathi
  mn: "mn-Cyrl", // Mongolian
  my: "my", // Myanmar (Burmese)
  ne: "ne", // Nepali
  nso: "nso", // Northern Sotho (Sepedi)
  no: "nb", // Norwegian
  or: "or", // Odia (Oriya)
  ps: "ps", // Pashto
  fa: "fa", // Persian
  "fa-AF": "prs", // Dari - bing calls it prs, the raw fa-AF is rejected
  pl: "pl", // Polish
  pt: "pt", // Portuguese
  "pt-PT": "pt-PT", // Portuguese (Portugal)
  "pt-BR": "pt", // Portuguese (Brazil)
  pa: "pa", // Punjabi
  ro: "ro", // Romanian
  rn: "run", // Rundi
  ru: "ru", // Russian
  sm: "sm", // Samoan
  sr: "sr-Cyrl", // Serbian
  st: "st", // Sesotho
  sn: "sn", // Shona
  sd: "sd", // Sindhi
  si: "si", // Sinhala (Sinhalese)
  sk: "sk", // Slovak
  sl: "sl", // Slovenian
  so: "so", // Somali
  es: "es", // Spanish
  sw: "sw", // Swahili
  sv: "sv", // Swedish
  ta: "ta", // Tamil
  tt: "tt", // Tatar
  te: "te", // Telugu
  th: "th", // Thai
  ti: "ti", // Tigrinya
  tn: "tn", // Tswana
  tr: "tr", // Turkish
  tk: "tk", // Turkmen
  uk: "uk", // Ukrainian
  ur: "ur", // Urdu
  ug: "ug", // Uyghur
  uz: "uz", // Uzbek
  vi: "vi", // Vietnamese
  cy: "cy", // Welsh
  xh: "xh", // Xhosa
  yo: "yo", // Yoruba
  yua: "yua", // Yucatec Maya
  zu: "zu", // Zulu
};

export default class bing extends BaseTranslator {
  static bingBaseUrl = "https://www.bing.com/ttranslatev3";
  static bingTokenUrl = "https://www.bing.com/translator";
  static bingChinaBaseUrl = "https://cn.bing.com/ttranslatev3";
  static bingChinaTokenUrl = "https://cn.bing.com/translator";

  static langCodeJson = bingLangCode;
  static bingAccessToken;
  static customAgent;
  static useChina = false; // switched on when only cn.bing.com is reachable (#50)
  static async requestTranslate(text, sourceLang, targetLang) {
    const { token, key, IG, IID, cookie } = await this.getBingAccessToken();

    const request = ky
      .post(this.useChina ? this.bingChinaBaseUrl : this.bingBaseUrl, {
        headers: {
          "User-Agent": this.customAgent || navigator.userAgent,
          Referer: this.useChina ? this.bingChinaTokenUrl : this.bingTokenUrl,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        searchParams: {
          IG,
          IID:
            IID && IID.length ? IID + "." + this.bingAccessToken.count++ : "",
          isVertical: "1",
        },
        body: new URLSearchParams({
          text,
          fromLang: sourceLang,
          to: targetLang,
          token,
          key,
        }),
      })
      .json();
    return await request.catch((error) => {
      this.bingAccessToken = undefined;
      throw error;
    });
  }
  static async wrapResponse(res, text, sourceLang, targetLang) {
    if (res && res[0]) {
      var transliteration = "";

      if (res[1]) {
        transliteration = res[1]["inputTransliteration"];
      }

      var detectedLang = res[0]["detectedLanguage"]["language"];
      var targetText = res[0]["translations"][0]["text"];
      return { targetText, detectedLang, transliteration };
    }
    // bing answers 200 with an error object when the token is refused
    this.bingAccessToken = undefined;
  }

  static async getBingAccessToken() {
    // reuse a cached token until it expires
    if (
      this.bingAccessToken &&
      Date.now() - this.bingAccessToken["tokenTs"] <=
        this.bingAccessToken["tokenExpiryInterval"]
    ) {
      return this.bingAccessToken;
    }
    // Try the global host first, then fall back to the China mirror
    // (cn.bing.com), which stays reachable when www.bing.com is blocked behind
    // the GFW (#50). The host that yields a token also serves the translate
    // request (see requestTranslate / useChina).
    for (const china of [false, true]) {
      try {
        const tokenUrl = china ? this.bingChinaTokenUrl : this.bingTokenUrl;
        this.bingAccessToken = await this.fetchBingToken(tokenUrl);
        this.useChina = china;
        return this.bingAccessToken;
      } catch (e) {
        console.log(e);
      }
    }
  }

  // https://github.com/plainheart/bing-translate-api/blob/dd0319e1046d925fa4cd4850e2323c5932de837a/src/index.js#L42
  static async fetchBingToken(tokenUrl) {
    const response = await ky(tokenUrl, {
      headers: {
        "User-Agent":
          this.customAgent ||
          (typeof navigator !== "undefined" ? navigator.userAgent : ""),
      },
    });
    const data = await response.text();
    const setCookies =
      response.headers.getSetCookie?.() ||
      (response.headers.get("set-cookie")
        ? [response.headers.get("set-cookie")]
        : []);
    const cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
    const IG = data.match(/IG:"([^"]+)"/)[1];
    const IID = data.match(/data-iid="([^"]+)"/)[1];
    const [_key, _token, interval] = JSON.parse(
      data.match(/params_AbusePreventionHelper\s?=\s?([^\]]+\])/)[1]
    );
    return {
      IG,
      IID,
      key: _key,
      token: _token,
      tokenTs: Date.now(),
      tokenExpiryInterval: interval,
      isAuthv2: undefined,
      count: 0,
      cookie,
    };
  }
}
