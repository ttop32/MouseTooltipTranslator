// image ocr in the offscreen document (Chrome, Edge). Extension pages are
// cross origin isolated (manifest), so the worker here can use several
// threads, which it can not inside a web page's iframe.
// A content script opens a port named paddleOcr and sends one request on it.

import browser from "webextension-polyfill";
import { doPaddleOcr, isValidOcrRequest } from "/src/ocr/paddleHost.js";

// background prepareOcr waits for this answer (up to 5 s) before the first port
browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === "ocrPing" && sender.id === browser.runtime.id) {
    return Promise.resolve({ isReady: true });
  }
});

browser.runtime.onConnect.addListener((port) => {
  if (port.name !== "paddleOcr" || port.sender?.id !== browser.runtime.id) {
    return;
  }
  port.onMessage.addListener((data) => {
    if (isValidOcrRequest(data)) {
      doPaddleOcr(data, port);
    }
  });
});
