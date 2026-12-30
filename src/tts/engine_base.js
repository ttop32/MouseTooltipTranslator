
import * as util from "/src/util";

export default class EngineTTS {
  static async playTTSEngine(text, voice, lang, rate, volume, timestamp) {
    throw new Error("Not implemented");
  }

  static async playAudioOffscreen(source, rate, volume, timestamp) {
    var response = await util.requestPlayTtsOffscreen(
      source,
      rate,
      volume,
      timestamp
    );
    if (response?.isFailed) {
      throw new Error("TTS audio could not be played");
    }
  }
}
