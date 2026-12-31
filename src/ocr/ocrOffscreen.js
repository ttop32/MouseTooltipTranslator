// image ocr in the offscreen document (Chrome, Edge). Extension pages are
// cross origin isolated (manifest), so the worker here can use several
// threads, which it can not inside a web page's iframe.
// A content script opens a port named paddleOcr and sends one request on it.

import browser from "webextension-polyfill";
import { doPaddleOcr, isValidOcrRequest } from "/src/ocr/paddleHost.js";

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
