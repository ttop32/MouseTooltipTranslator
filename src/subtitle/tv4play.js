import DOMSubtitleVideo from "./domSubtitleVideo";

export default class TV4Play extends DOMSubtitleVideo {
  static sitePattern = /^https:\/\/(?:www\.)?tv4play\.se(?:\/|$)/;
  static playerSelector = "video";
  static captionContainerSelector = "#html-subtitles";
  static nativeSubtitleSelector = "#html-subtitles";
  static errorLabel = "TV4 Play Translator";
  static overlay = null;
  static lastText = "";
  static cache = new Map();
}
