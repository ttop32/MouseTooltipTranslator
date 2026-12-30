import DOMSubtitleVideo from "./domSubtitleVideo";

export default class DR extends DOMSubtitleVideo {
  static sitePattern = /^https:\/\/(?:www\.)?dr\.dk(?:\/|$)/i;
  static playerSelector = "video";
  static captionContainerSelector = ".vjs-text-track-display";
  static nativeSubtitleSelector = ".vjs-text-track-display";
  static errorLabel = "DR Translator";
  static overlay = null;
  static lastText = "";
  static cache = new Map();

  static getSubtitleOverlayParent() {
    const video = document.querySelector(this.playerSelector);
    return video?.closest(".video-js") || video?.parentElement;
  }
}
