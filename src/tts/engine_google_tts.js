import EngineTTS from "./engine_base.js";

const maxTextLength = 200; // longer requests are answered with http 400

export default class GoogleTranslateTTS extends EngineTTS {
  static async playTTSEngine(text, voice, lang, rate, volume, timestamp) {
    var textList = this.splitText(text, lang);
    for (const [index, sentence] of textList.entries()) {
      try {
        await this.playTTSByGoogle(
          sentence,
          voice,
          lang,
          rate,
          volume,
          timestamp
        );
      } catch (error) {
        error.remainingText = textList.slice(index).join(" ");
        throw error;
      }
    }
  }
  static async playTTSByGoogle(text, voice, lang, rate, volume, timestamp) {
    var googleTranslateTtsUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
      text
    )}&tl=${lang || voice}&client=tw-ob`;
    await this.playAudioOffscreen(
      googleTranslateTtsUrl,
      rate,
      volume,
      timestamp
    );
  }

  static splitText(text, lang) {
    var segmenter = new Intl.Segmenter(lang, { granularity: "sentence" });
    var wordsMeta = [...segmenter.segment(text)];
    var wordList = wordsMeta.map((word) => word.segment);
    return wordList
      .flatMap((sentence) => this.splitLongText(sentence.trim()))
      .filter((sentence) => sentence);
  }

  static splitLongText(text) {
    var list = [];
    while (text.length > maxTextLength) {
      var end = text.lastIndexOf(" ", maxTextLength);
      if (end <= 0) {
        end = maxTextLength;
        if (/[\uD800-\uDBFF]/.test(text[end - 1])) {
          end--;
        }
      }
      list.push(text.slice(0, end));
      text = text.slice(end).trim();
    }
    list.push(text);
    return list;
  }
}
