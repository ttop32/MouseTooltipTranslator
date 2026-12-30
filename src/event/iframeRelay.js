// Google Docs and BookFusion keep the keyboard / text in an iframe of their own:
// relay its events to the document this script listens on
import $ from "jquery";
import browser from "webextension-polyfill";
import { getFirstExpandedRangeInDoc } from "/src/event/mouseover";
import * as util from "/src/util";

export var bookFusionActiveIframe = null; // read only for importers (live binding)

export function checkGoogleDocs(signal) {
  if (!util.isGoogleDoc()) {
    return;
  }
  interceptGoogleDocKeyEvent(signal);
}

async function interceptGoogleDocKeyEvent(signal) {
  await util.waitUntilForever(() => $(".docs-texteventtarget-iframe")?.get(0));
  var iframe = $(".docs-texteventtarget-iframe")?.get(0);

  ["keydown", "keyup"].forEach((eventName) => {
    iframe?.contentWindow.addEventListener(eventName, (e) => {
      var evt = new CustomEvent(eventName, {
        bubbles: true,
        cancelable: false,
      });
      relayKeyInfo(evt, e);
      document.dispatchEvent(evt);
    }, { signal });
  });
}

// the page can't see these: they live on our side of the event only
function relayKeyInfo(evt, e) {
  evt.isMttRelay = true;
  for (var name of [
    "key",
    "code",
    "ctrlKey",
    "shiftKey",
    "altKey",
    "metaKey",
    "repeat",
  ]) {
    evt[name] = e?.[name];
  }
}

export function injectGoogleDocAnnotation() {
  if (!util.isGoogleDoc()) {
    return;
  }
  var s = document.createElement("script");
  s.src = browser.runtime.getURL("googleDocInject.js"); //chrome.runtime.getURL("js/docs-canvas.js");
  document.documentElement.appendChild(s);
}

export function bindBookFusionIframe(signal) {
  if (!util.isBookFusion()) return;
  const bound = new WeakSet();
  // clear polling on content script reload/destruct (controller.abort)
  const bindInterval = setInterval(() => {
    const iframes = document.querySelectorAll('iframe[id^="bf-epub-view-"]');
    for (const iframe of iframes) {
      if (bound.has(iframe) || !iframe.contentWindow) continue;
      bound.add(iframe);
      const win = iframe.contentWindow;
      const dispatchSelect = (text) => {
        const evt = new CustomEvent("selectionEnd", { bubbles: true, cancelable: false });
        evt.selectedText = text;
        document.dispatchEvent(evt);
      };
      let selectTimer;
      let lastGoodSelection = "";
      let selectionDispatchLock = false;
      let lockTimer;
      win.document.addEventListener("selectionchange", () => {
        const text = win.getSelection()?.toString() || "";
        if (text) lastGoodSelection = text;
        clearTimeout(selectTimer);
        selectTimer = setTimeout(() => {
          const current = win.getSelection()?.toString() || "";
          if (current) {
            dispatchSelect(current);
          } else if (!selectionDispatchLock) {
            lastGoodSelection = "";
            dispatchSelect("");
          }
        }, 700);
      }, { signal });
      // capture=true: fires before BookFusion's bubble handlers that may clear selection
      win.document.addEventListener("mouseup", () => {
        clearTimeout(selectTimer);
        const text = win.getSelection()?.toString() || lastGoodSelection || "";
        lastGoodSelection = "";
        if (text) {
          selectionDispatchLock = true;
          clearTimeout(lockTimer);
          lockTimer = setTimeout(() => { selectionDispatchLock = false; }, 3000);
        }
        dispatchSelect(text);
      }, { capture: true, signal });
      win.document.addEventListener("mousemove", (e) => {
        bookFusionActiveIframe = iframe;
        const clRect = iframe.getBoundingClientRect();
        const scaleX = clRect.width / (iframe.offsetWidth || 1);
        const scaleY = clRect.height / (iframe.offsetHeight || 1);
        const evt = new CustomEvent("mousemove", { bubbles: true, cancelable: false });
        evt.ebookWindow = iframe.contentWindow;
        evt.clientX = e.clientX * scaleX + clRect.left;
        evt.clientY = e.clientY * scaleY + clRect.top;
        evt.iframeX = e.clientX;
        evt.iframeY = e.clientY;
        document.dispatchEvent(evt);
      }, { signal });
      ["keydown", "keyup"].forEach((eventName) => {
        win.addEventListener(eventName, (e) => {
          const evt = new CustomEvent(eventName, { bubbles: true, cancelable: false });
          relayKeyInfo(evt, e);
          document.dispatchEvent(evt);
        }, { signal });
      });
    }
  }, 1000);
  signal.addEventListener("abort", () => clearInterval(bindInterval));
}

export function syncBookFusionActiveIframe(range) {
  if (!util.isBookFusion() || !range) return;
  for (const iframe of document.querySelectorAll('iframe[id^="bf-epub-view-"]')) {
    if (iframe.contentDocument?.contains(range.startContainer)) {
      bookFusionActiveIframe = iframe;
      return;
    }
  }
}

export function getNextBookFusionChapterRange(currentRange, detectType) {
  if (!util.isBookFusion() || !currentRange) return null;
  const iframes = Array.from(document.querySelectorAll('iframe[id^="bf-epub-view-"]'));
  const idx = iframes.findIndex((f) => f.contentDocument?.contains(currentRange.startContainer));
  if (idx < 0 || idx >= iframes.length - 1) return null;
  return getFirstExpandedRangeInDoc(iframes[idx + 1].contentDocument, detectType);
}
