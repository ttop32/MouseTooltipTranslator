import ky from "ky";
import bing from "/src/translator/bing";
import EngineTTS from "./engine_base.js";

import * as util from "/src/util";

let bingTtsUrl = "https://www.bing.com/tfettts";
let bingChinaTtsUrl = "https://cn.bing.com/tfettts";

export default class BingTTS extends EngineTTS {
  static async playTTSEngine(text, voice, lang, rate, volume, timestamp) {
    var ttsBlob = await this.requestBingTtsBlob(text, voice, rate);
    var base64Url = await util.getBase64Url(ttsBlob);
    await this.playAudioOffscreen(base64Url, 1, volume, timestamp);
  }

  static async requestBingTtsBlob(
    text,
    voice = "en-US-AriaNeural",
    rate
  ) {
    const { token, key, IG, IID } = await bing.getBingAccessToken();
    // `<prosody pitch='+${pitch}Hz' rate ='+${rate}%' volume='+${volume}%'></prosody>`
    //  <voice xml:lang='en-US' xml:gender='Female' name='en-US-AriaNeural'></voice>
    var voiceSplit = voice.split("-");
    voiceSplit = voiceSplit.slice(0, -1);
    var locale = voiceSplit.join("-");
    var rate100 = rate * 100 - 100;
    var ssmlText = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    return await ky
      .post(bing.useChina ? bingChinaTtsUrl : bingTtsUrl, {
        searchParams: {
          IG,
          IID:
            IID && IID.length ? IID + "." + bing.bingAccessToken.count++ : "",
          isVertical: "1",
        },
        body: new URLSearchParams({
          ssml: `<speak version='1.0' xml:lang='${locale}'><voice name='${voice}'><prosody rate='${rate100}%' volume='100%'>${ssmlText}</prosody></voice></speak>`,
          token,
          key,
        }),
      })
      .blob();
  }
}
