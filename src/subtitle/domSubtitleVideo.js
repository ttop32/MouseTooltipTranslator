import $ from "jquery";
import BaseVideo from "./baseVideo";
import * as util from "/src/util";
import { isLangExcluded, isRedundantTranslation } from "/src/util/lang.js";

export default class DOMSubtitleVideo extends BaseVideo {
  static nativeSubtitleSelector = "";
  static errorLabel = "Subtitle Translator";
  static useManualIntercept = true;
  static overlay = null;
  static nativeHideStyle = null;
  static lastText = "";
  static cache = new Map();
  static video = null;
  static observerRoot = null;
  static captionObserver = null;

  static async initInjectScript() {}

  static async handleVideo(setting) {
    await super.handleVideo(setting);
    if (this.overlay) this.initVariable(setting);
    this.applyDetectSubtitle();
  }

  static isSubtitleOff() {
    return this.setting["detectSubtitle"] == "null";
  }

  // give the site its own subtitle back while the feature is off
  static applyDetectSubtitle() {
    if (!this.overlay) return;
    this.lastText = "";
    this.overlay.replaceChildren();
    if (this.nativeHideStyle) {
      this.nativeHideStyle.disabled = this.isSubtitleOff();
    }
    this.updateCaption();
  }

  static getSubtitleOverlayParent() {
    return document.querySelector("video")?.parentElement;
  }

  static getCaptionObserverRoot(container) {
    return container;
  }

  static async listenCaptionHover() {
    if (!this.captionContainerSelector) return;
    await this.waitUntil(() => $(this.captionContainerSelector).get(0));
    this.video = this.getPlayer();
    this.createOverlay();
    this.captionObserver = new MutationObserver(() => this.updateCaption());
    this.attachCaption();

    // sites swap the player or caption container without a page load
    new MutationObserver(() => this.attachCaption()).observe(
      document.documentElement,
      { childList: true, subtree: true }
    );
  }

  static attachCaption() {
    const video = this.getPlayer();
    if (video && video !== this.video) {
      this.video = video;
      this.isPaused = video.paused;
      this.pausedByExtension = false;
      this.listenPlay();
      this.listenPause();
    }

    this.attachOverlay();

    const container = $(this.captionContainerSelector).get(0);
    const root = container && this.getCaptionObserverRoot(container);
    if (root && root !== this.observerRoot) {
      this.observerRoot = root;
      this.captionObserver.disconnect();
      this.captionObserver.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      this.updateCaption();
    } else if (!container && this.lastText) {
      this.updateCaption();
    }
  }

  static updateCaption() {
    if (this.isSubtitleOff()) return;
    const container = $(this.captionContainerSelector).get(0);
    const text = (container?.innerText || container?.textContent || "").trim();
    if (text === this.lastText) return;
    this.lastText = text;
    if (!text) {
      this.overlay.replaceChildren();
      return;
    }

    const el = document.createElement("div");
    el.innerText = text;
    this.overlay.replaceChildren(el);
    this.translateInPlace(el, text);
  }

  static createOverlay() {
    const overlay = document.createElement("div");
    overlay.style.cssText =
      "position:absolute;left:0;right:0;bottom:8%;text-align:center;" +
      "z-index:9999;pointer-events:auto;";

    this.overlay = overlay;

    if (this.nativeSubtitleSelector) {
      const styleEl = document.createElement("style");
      styleEl.textContent =
        `${this.nativeSubtitleSelector}{opacity:0!important;pointer-events:none!important;}`;
      document.head.appendChild(styleEl);
      styleEl.disabled = this.isSubtitleOff();
      this.nativeHideStyle = styleEl;
    }

    overlay.addEventListener("mouseenter", () => this.pause());
    overlay.addEventListener("mouseleave", () => this.play());
  }

  static attachOverlay() {
    const videoParent = this.getSubtitleOverlayParent();
    if (!videoParent || this.overlay.parentElement === videoParent) return;
    if (getComputedStyle(videoParent).position === "static") {
      videoParent.style.position = "relative";
    }
    videoParent.appendChild(this.overlay);
  }

  static translateInPlace(el, text) {
    const mode = this.setting["detectSubtitle"];
    if (mode === "sourcesinglesub") {
      el.replaceChildren(this.createSubtitleEl(text));
      return;
    }

    const isDual = mode === "dualsub";
    const cached = this.cache.get(this.getCacheKey(text));
    if (cached) {
      this.applyTranslation(el, text, cached.text, isDual && !cached.isSourceOnly);
      return;
    }

    el.replaceChildren(...(isDual ? [this.createSubtitleEl(text)] : []));
    this.fetchAndApply(el, text, isDual);
  }

  static getCacheKey(text) {
    return `${this.setting["translateTarget"]}|${text}`;
  }

  static async fetchAndApply(el, text, isDual) {
    const sourceLang = this.setting["translateSource"];
    const targetLang = this.setting["translateTarget"];
    const cacheKey = this.getCacheKey(text);
    try {
      const result = await util.requestTranslate(
        text,
        sourceLang,
        targetLang,
        this.setting["translateReverseTarget"]
      );
      if (!result?.targetText || result.isBroken) {
        if (this.lastText === text) {
          this.applyTranslation(el, text, text, false);
        }
        return;
      }
      const isSourceOnly =
        isRedundantTranslation(
          text,
          result.targetText,
          result.sourceLang,
          result.targetLang
        ) ||
        (isDual &&
          isLangExcluded(this.setting["langExcludeList"], result.sourceLang));
      const translated = isSourceOnly ? text : result.targetText;
      this.cache.set(cacheKey, { text: translated, isSourceOnly });
      if (this.lastText !== text) return;
      this.applyTranslation(el, text, translated, isDual && !isSourceOnly);
    } catch (error) {
      if (this.lastText === text) {
        this.applyTranslation(el, text, text, false);
      }
      console.error(`[${this.errorLabel}]`, error);
    }
  }

  static applyTranslation(el, original, translated, isDual) {
    el.replaceChildren();
    if (isDual) el.appendChild(this.createSubtitleEl(original));
    el.appendChild(this.createSubtitleEl(translated));
  }

  static createSubtitleEl(text) {
    const p = document.createElement("p");
    p.style.cssText =
      `font-size:${Math.round(this.setting["tooltipFontSize"] * 1.5)}px;margin:0.12em 0;text-align:center;display:block;`;
    const span = document.createElement("span");
    span.textContent = text;
    span.style.cssText =
      "color:white;background:rgba(0,0,0,0.75);padding:0.08em 0.4em;" +
      "border-radius:4px;display:inline-block;";
    p.appendChild(span);
    return p;
  }

  static handleUrlChange() {
    this.pausedByExtension = false;
    this.lastText = "";
    if (this.overlay) this.overlay.replaceChildren();
  }

  static getVideoId() { return null; }
  static guessVideoLang() { return null; }
  static guessSubtitleLang() { return null; }
  static async requestSubtitle() { return null; }
  static parseSubtitle(sub) { return sub; }
  static mergeSubtitles(sub1) { return sub1; }
}
