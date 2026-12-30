import browser from "webextension-polyfill";
import EngineTTS from "./engine_base.js";

export default class BrowserTTS extends EngineTTS {
  static async playTTSEngine(text, voice, lang, rate, volume) {
    if (!browser?.tts) {
      return;
    }
    return new Promise((resolve, reject) => {
      var speaking = browser.tts.speak(text, {
        ...(lang ? { lang } : {}),
        voiceName: voice,
        volume,
        rate,
        onEvent: (event) => {
          if (
            ["end", "interrupted", "cancelled", "error"].includes(event.type)
          ) {
            resolve();
          }
        },
      });
      // a rejected speak() never sends an event
      Promise.resolve(speaking).catch((error) => {
        console.log(error);
        resolve();
      });
    });
  }
}
