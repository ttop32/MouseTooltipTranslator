"use strict";

// only files that a manifest, an html page or getURL() loads by name
module.exports = {
  background: "./src/background.js",
  contentScript: "./src/contentScript.js",
  popup: "./src/popup.js",
  offscreen: "./src/tts/offscreen.js",
  ocrIframe: "./src/ocr/ocrIframe.js",
  opencvHandler: "./src/ocr/opencvHandler.js",
  subtitle: "./src/subtitle/subtitle.js",
  googleDocInject: "./src/googleDoc/googleDocInject.js",
  pdfInject: "./src/pdf/pdfInject.js",
  ebookEventInject: "./src/ebook/ebookEventInject.js",
};
