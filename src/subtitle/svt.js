import DOMSubtitleVideo from "./domSubtitleVideo";

export default class SVT extends DOMSubtitleVideo {
  static sitePattern = /^(https:\/\/)(www\.svtplay\.se)/;
  static playerSelector = "video";
  static captionContainerSelector = '[data-rt="subtitles-container"]';
  static nativeSubtitleSelector = '[data-rt="subtitles-container"]';
  static errorLabel = "SVT Translator";
  static overlay = null;
  static lastText = "";
  static cache = new Map();
}
