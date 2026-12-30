import BaseTranslator from "./baseTranslator";
import { isSameLanguage } from "/src/util/lang.js";

export default class browserAPI extends BaseTranslator {
  static langCodeJson = { "zh-CN": "zh", "zh-TW": "zh-Hant" };
  static detector = null;
  static translators = {};

  static async requestTranslate(text, sourceLang, targetLang) {
    if (typeof Translator === "undefined" || typeof LanguageDetector === "undefined") {
      throw new Error("Chrome Translator API not available. Requires Chrome 138+");
    }

    try {
      // Check if the new Chrome translation APIs are available

      let detectedLang = sourceLang;

      // Always use language detector for better accuracy
      if (sourceLang === "auto") {
        if (!this.detector) {
          this.detector = await LanguageDetector.create();
        }
        const results = await this.detector.detect(text);

        if (results && results.length > 0 && results[0].confidence > 0.5) {
          detectedLang = results[0].detectedLanguage;
        }else{
          throw new Error("Language detection failed or confidence too low.");
        }
      }

      // Skip translation if source and target languages are the same
      // (pt vs pt-BR included - the built-in API has no variant pair either)
      if (isSameLanguage(detectedLang, targetLang) || detectedLang === targetLang) {
        return { targetText: text, detectedLang };
      }

      // Preload translator availability
      const availability = await Translator.availability({
        sourceLanguage: detectedLang,
        targetLanguage: targetLang
      });

      if (availability === "unavailable") {
        throw new Error(`Translator not available for ${detectedLang} to ${targetLang}.`);
      }

      const translatorKey = `${detectedLang}-${targetLang}`;
      
      // Create translator and monitor download progress
      if (!this.translators[translatorKey]) {
        this.translators[translatorKey] = await Translator.create({
          sourceLanguage: detectedLang,
          targetLanguage: targetLang,
          monitor(monitor) {
            monitor.addEventListener("downloadprogress", (e) => {
              console.log(`Downloaded ${Math.floor(e.loaded * 100)}%`);
              console.log(e);
            });
          },
        });
      }

      const targetText = await this.translators[translatorKey].translate(text);

      return {
        targetText,
        detectedLang,
      };
    } catch (error) {
      console.error("Translation failed:", error);
      throw error;
    }
  }

  static async wrapResponse(res, text, sourceLang, targetLang) {
    return {
      targetText: res.targetText,
      detectedLang: res.detectedLang,
    };
  }

  static cleanup() {
    if (this.detector) {
      this.detector.destroy();
      this.detector = null;
    }
    for (const key in this.translators) {
      if (this.translators[key]) {
        this.translators[key].destroy();
        delete this.translators[key];
      }
    }
  }
}
