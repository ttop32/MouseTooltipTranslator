import $ from "jquery";
import delay from "delay";

import browser from "webextension-polyfill";
import * as util from "/src/util";
import TextUtil from "/src/util/text_util.js";
import tippy, { sticky, hideAll } from "tippy.js";
import { getRtlDir } from "/src/util/lang.js";
import * as i18n from "/src/util/i18n.js";
import { showNotice, hideNotice } from "/src/event/notice.js";
import { getCanvasImage } from "/src/ocr/canvasImage.js";

var ocrHistory = {};
var iFrames = {};
var ocrResultHistory = {}; // store ocr result to avoid duplicate request
var readingKeys = new Set(); // images whose ocr is still running
var canvasInfos = new WeakMap(); // canvas -> {key, width, height}
var canvasCount = 0;
var setting;
var ocrFrameName = "ocrFrame";
// var ocrFrameName="ocrFrameDebug"
var requestTimeout = 1000 * 180;
var pendingRequests = new Set();
var overlayCleanups = [];
var overlayObserver;
var isOffscreen = false; // Chrome, Edge: read in the offscreen document, else in our iframe
var runningRegionOcr = 0;
const textSimilarityThreshold = 0.8; // Threshold for text similarity
var textLengthMultiplier = 7; // Multiplier for text length gap filtering

//detect mouse positioned image to process ocr in ocr.html iframe
//create text box from ocr result
export async function checkImage(x, y, currentSetting, keyDownList) {
  // if  ocr is not on or no key bind, skip
  // if mouse target is not image, skip
  // if already ocr processed,skip
  if ( !keyDownList[currentSetting["keyDownOCR"]] ) {
    return;
  }
  var img = util.getPointedImg(x, y);
  if (!img || ocrHistory[getImgKey(img)]) {
    return;
  }
  setting = currentSetting;
  var key = getImgKey(img);
  ocrHistory[key] = img;
  ocrResultHistory[key] = [];
  readingKeys.add(key);
  var lang = setting["ocrLang"];
  makeLoadingMouseStyle(img, x, y);
  // with "Always" every image under the mouse is read, so stay quiet
  var showsNotice = setting["keyDownOCR"] !== "always";
  var results = ocrResultHistory[key];
  var noticeTimer = setTimeout(() => {
    if (showsNotice) {
      showNotice(i18n.getMessage("Reading_image_text") || "Reading image text");
    }
  }, 1000);

  try {
    var isRead = await runImageOcr(img, lang);
    clearTimeout(noticeTimer);
    if (isRead && showsNotice && results === ocrResultHistory[key]) {
      if (results.length) {
        hideNotice();
      } else {
        showNotice(
          i18n.getMessage("No_text_found_with_this_OCR_language") ||
            "No text found with this OCR language",
          5000
        );
      }
    }
  } catch (err) {
    console.log(err);
    readingKeys.delete(key);
    resetOcrFrame();
    // let the user try the same image again, but not on every mouse move
    var history = ocrHistory;
    setTimeout(() => delete history[key], 3000);
  } finally {
    readingKeys.delete(key);
    clearTimeout(noticeTimer);
    makeNormalMouseStyle();
  }
}

async function runImageOcr(img, lang) {
  //init env, load iframe and image
  // var start = new Date().getTime();
  var base64Url = (
    await Promise.all([getBase64Image(img), prepareOcr()])
  )[0];
  // console.log("Execution time: " + (new Date().getTime() - start));

  var res = await requestPaddleOcr(getImgKey(img), lang, base64Url);
  if (res) {
    await showOcrPage(img, res.ocrData, lang);
  }
  return !!res; // a failure already showed its own notice
}

export function removeAllOcrEnv() {
  makeNormalMouseStyle();
  resetOcrFrame();
  if (!runningRegionOcr) {
    hideNotice();
  }
  removeOcrBlock();
  overlayObserver?.disconnect();
  hideAll({ duration: 0 });
  // an image still being read keeps its place, so its translations still show
  // when it is done (the first one waits for the models, long enough to leave)
  ocrHistory = keepReading(ocrHistory);
  ocrResultHistory = keepReading(ocrResultHistory);
}

function keepReading(history) {
  return Object.fromEntries(
    Object.entries(history).filter(([key]) => readingKeys.has(key))
  );
}

// create ocr==================
async function prepareOcr() {
  var res = await util.sendMessage({ type: "prepareOcr" }).catch(() => null);
  isOffscreen = !!res?.isOffscreen;
  if (!isOffscreen) {
    await initOCRIframe();
  }
}
async function initOCRIframe() {
  await createIframe(ocrFrameName, "/ocr.html");
}

async function createIframe(name, htmlPath) {
  if (!iFrames[name]?.frame.isConnected) {
    iFrames[name] = loadScript(name, htmlPath);
  }
  await iFrames[name].loaded;
}

function loadScript(name, htmlPath) {
  var debugCSS = {
    width: "700",
    height: "700",
    pointerEvents: "auto",
    opacity: 1.0,
  };
  var iFrameCSS = {
    width: "1",
    height: "1",
    pointerEvents: "none",
    opacity: 0.0,
  };

  var frame;
  var loaded = new Promise(function (resolve) {
    frame = $("<iframe />", {
      name: name,
      id: name,
      src: util.getUrlExt(htmlPath),
      css: name.includes("Debug") ? debugCSS : iFrameCSS, // use debug css for debug iframe
    })
      .appendTo("body")
      .on("load", resolve)
      .get(0);
    setTimeout(resolve, 30000); // never loads when the page removes it
  });
  return { frame, loaded };
}

// request ocr  iframe ==========
// PaddleOCR finds the text lines by itself. Returns nothing when it fails.
async function requestPaddleOcr(mainUrl, lang, base64Url) {
  if (!base64Url) {
    return;
  }
  var type;
  try {
    var res = await postMessage(
      { type: "ocr", mainUrl, lang, base64Url },
      showOcrProgress
    );
    type = res.type;
  } catch (err) {
    if (err.message === "ocr canceled") {
      throw err;
    }
    console.log(err);
  }
  if (type === "ocrSuccess") {
    hideNotice();
    return res;
  }
  showNotice(
    type === "ocrUnsupported"
      ? i18n.getMessage("This_OCR_language_is_not_supported") ||
          "This OCR language is not supported"
      : i18n.getMessage("Image_text_could_not_be_read") ||
          "Image text could not be read",
    5000
  );
}

function showOcrProgress({ stage, loaded, total }) {
  var percent = ` ${Math.floor((loaded / total) * 100)}%`;
  var text = {
    wait: i18n.getMessage("Waiting_for_the_previous_image") || "Waiting for the previous image",
    load: i18n.getMessage("Preparing_OCR_model") || "Preparing OCR model",
    read: (i18n.getMessage("Reading_image_text") || "Reading image text") + percent,
  }[stage];
  // the download is the only stage a worker from before 0.1.254 sent, without a stage
  showNotice(text || (i18n.getMessage("Downloading_OCR_Model") || "Downloading PaddleOCR model...") + percent);
}

// The request is addressed to the extension origin, so it is dropped if the page
// swapped the frame, and the answer comes back on a port the page never sees.
// The offscreen document is reached on a runtime port, which pages can not open.
function postMessage(data, onProgress) {
  return new Promise((resolve, reject) => {
    var port;
    var isDone = false;
    var finish = (settle, value) => {
      if (isDone) return;
      isDone = true;
      clearTimeout(timer);
      pendingRequests.delete(cancel);
      try {
        isOffscreen ? port?.disconnect() : port?.close();
      } catch (err) {}
      settle(value);
    };
    var cancel = () => finish(reject, new Error("ocr canceled"));
    var expire = () => finish(reject, new Error("ocr timeout"));
    var timer = setTimeout(expire, requestTimeout);
    pendingRequests.add(cancel);
    var onMessage = (message) => {
      if (message.type === "ocrProgress") {
        clearTimeout(timer);
        timer = setTimeout(expire, requestTimeout);
        onProgress(message);
        return;
      }
      finish(resolve, message);
    };
    try {
      if (isOffscreen) {
        port = browser.runtime.connect({ name: "paddleOcr" });
        port.onMessage.addListener(onMessage);
        // closed by the browser, or the document was not there
        port.onDisconnect.addListener(() =>
          finish(reject, new Error("ocr document closed"))
        );
        port.postMessage(data);
      } else {
        var { port1, port2 } = new MessageChannel();
        port = port1;
        port1.onmessage = (e) => onMessage(e.data);
        iFrames[ocrFrameName].frame.contentWindow.postMessage(
          data,
          new URL(util.getUrlExt("/")).origin,
          [port2]
        );
      }
    } catch (err) {
      cancel();
    }
  });
}

// a canvas has no address, so it gets a name of its own
function getImgKey(img) {
  if (img.tagName !== "CANVAS") return img.src;
  if (!canvasInfos.has(img)) {
    canvasInfos.set(img, { key: `canvas-${++canvasCount}` });
  }
  return canvasInfos.get(img).key;
}

async function getBase64Image(img) {
  if (img.tagName === "CANVAS") {
    hideNotice(); // a screenshot would show it
    var { base64Url, width, height } = await getCanvasImage(img);
    Object.assign(canvasInfos.get(img), { width, height });
    return base64Url;
  }
  var url = img.src;
  var base64Url = await util.getBase64(url); //load from tab
  if (!base64Url) {
    var { base64Url } = await util.requestBase64(url); //load from background
  }
  return base64Url;
}

// show ocr result ==============================
// all the text of the image is translated at once, so the engine sees the context
async function showOcrPage(img, ocrData, lang) {
  var isVertical = lang.includes("vert");
  var textBoxList = sortReadingOrder(getTextBoxList(ocrData), isVertical);
  textBoxList.forEach((textBox) => adjustTextBoxBbox(textBox, 1));
  await showTooltipBoxes(
    img,
    textBoxList,
    await translateOcrPage(textBoxList, isVertical ? "" : " ")
  );
}

async function translateOcrPage(textBoxList, lineSeparator) {
  var maxLength = setting["translatorVendor"] === "localLlm" ? 4000 : 700;
  var results = new Map();
  var batch = [];
  var length = 0;

  var translateItems = async () => {
    var items = batch;
    batch = [];
    length = 0;
    if (items.length < 2) return; // translated on its own later
    var res = await translateOcrText(items.map(({ line }) => line).join("\n"));
    var lines = res?.targetText?.split("\n").filter((line) => line.trim());
    if (res?.isBroken || lines?.length === items.length) {
      items.forEach(({ textBox }, i) =>
        results.set(
          textBox,
          res.isBroken ? res : { ...res, targetText: lines[i].trim() }
        )
      );
    }
  };

  for (var textBox of textBoxList) {
    var line = textBox["text"].trim().replace(/\s*\n\s*/g, lineSeparator);
    var lineLength = new TextEncoder().encode(line).length;
    if (length + lineLength > maxLength) {
      await translateItems();
    }
    batch.push({ textBox, line });
    length += lineLength;
  }
  await translateItems();
  return results;
}

// top to bottom, boxes at the same height from right to left for manga
export function sortReadingOrder(textBoxList, isRightToLeft) {
  var rows = [];
  for (var textBox of [...textBoxList].sort((a, b) => a.bbox.y0 - b.bbox.y0)) {
    var { y0, y1 } = textBox.bbox;
    var first = rows.at(-1)?.[0].bbox;
    var overlap = first ? Math.min(first.y1, y1) - Math.max(first.y0, y0) : 0;
    if (first && overlap > 0.5 * Math.min(first.y1 - first.y0, y1 - y0)) {
      rows.at(-1).push(textBox);
    } else {
      rows.push([textBox]);
    }
  }
  return rows.flatMap((row) =>
    row.sort((a, b) => (a.bbox.x0 - b.bbox.x0) * (isRightToLeft ? -1 : 1))
  );
}

async function showTooltipBoxes(img, textBoxList, translations) {
  if (!ocrResultHistory[getImgKey(img)]) {
    return; // ocr was reset meanwhile
  }
  var filteredTextBoxList = filterDuplicateOcr(
    ocrResultHistory[getImgKey(img)],
    textBoxList
  );

  for (var textBox of filteredTextBoxList) {
    var { targetText, targetLang, isBroken } =
      translations?.get(textBox) ||
      (await translateOcrText(textBox["text"])) ||
      {};
    var history = ocrResultHistory[getImgKey(img)];
    if (!history?.includes(textBox)) {
      return; // ocr was reset while translating
    }
    if (isBroken && targetText) {
      showNotice(targetText, 5000);
    }
    if (
      textBox.isReplaced ||
      isBroken ||
      !targetText ||
      targetText.length < 2 || // Skip if translation is empty or too short
      // Filter large translate text length gap
      targetText.length > textBox["text"].length * textLengthMultiplier
    ) {
      continue;
    }

    const isAlreadyTranslated = history.some(
      (prev) =>
        prev.targetText &&
        !prev.isReplaced &&
        !textBox.replaces.includes(prev) &&
        calculateTextSimilarity(prev.targetText, targetText) >
          textSimilarityThreshold
    );
    if (isAlreadyTranslated) {
      continue;
    }

    textBox.replaces.forEach((prev) => {
      prev.isReplaced = true;
      prev.remove?.();
    });
    textBox.targetText = targetText;
    addTooltipBox(img, textBox, targetText, targetLang);
  }
}

function calculateTextSimilarity(text1, text2) {
  // Calculate Levenshtein distance between two strings
  const len1 = text1.length;
  const len2 = text2.length;
  const dp = Array.from({ length: len1 + 1 }, () => Array(len2 + 1).fill(0));

  for (let i = 0; i <= len1; i++) dp[i][0] = i;
  for (let j = 0; j <= len2; j++) dp[0][j] = j;

  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      if (text1[i - 1] === text2[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]) + 1;
      }
    }
  }

  const levenshteinDistance = dp[len1][len2];
  const maxLen = Math.max(len1, len2); // Set maxLen to the maximum length of the two strings

  // Return similarity ratio
  return 1 - levenshteinDistance / maxLen;
}

// several passes read the same image, keep the most confident one per place
export function filterDuplicateOcr(history, textBoxList) {
  return textBoxList.filter((textBox) => {
    var current = history.filter((prev) => !prev.isReplaced);
    textBox.replaces = current.filter((prev) =>
      isSamePlace(prev.bbox, textBox.bbox)
    );
    var isDuplicate = textBox.replaces.length
      ? textBox.replaces.some((prev) => prev.confidence >= textBox.confidence)
      : current.some(
          (prev) =>
            calculateTextSimilarity(prev.text, textBox.text) >
            textSimilarityThreshold
        );
    if (!isDuplicate) {
      history.push(textBox);
    }
    return !isDuplicate;
  });
}

// one box covers most of the other, such as a single line of a bubble
export function isSamePlace(a, b) {
  var width = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  var height = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return (
    width > 0 &&
    height > 0 &&
    width * height > 0.5 * Math.min(getBboxSize(a), getBboxSize(b))
  );
}

function adjustTextBoxBbox(textBox, ratio) {
  textBox["bbox"]["x0"] = Math.floor(textBox["bbox"]["x0"] / ratio);
  textBox["bbox"]["y0"] = Math.floor(textBox["bbox"]["y0"] / ratio);
  textBox["bbox"]["x1"] = Math.ceil(textBox["bbox"]["x1"] / ratio);
  textBox["bbox"]["y1"] = Math.ceil(textBox["bbox"]["y1"] / ratio);
}

// same look and place as 0.1.249: above the lower part of the text line
function addTooltipBox(img, textBox, text, targetLang) {
  // Create a tooltip element using Tippy.js
  var zIndex = 100000 + textBox["text"].length + textBox["confidence"]; // Adjust z-index based on text length
  var tooltipWidth = Math.max(
    200,
    textBox["bbox"]["x1"] - textBox["bbox"]["x0"]
  );
  const tooltipContent = $("<span/>", {
    text: text,
    dir: getRtlDir(targetLang),
    css: {
      wordWrap: "break-word",
      zIndex: 100000, // Ensure tooltip content is in front
      pointerEvents: "auto", // Allow pointer interactions with the tooltip content
    },
  });
  const tooltipTarget = $("<div/>", {
    css: {
      position: "absolute",
      height: `1px`,
      zIndex,
      pointerEvents: "none",
    },
  }).appendTo(img.parentElement);

  const instance = tippy(tooltipTarget[0], {
    content: tooltipContent[0],
    allowHTML: true,
    theme: "ocr",
    placement: "top",
    zIndex,
    arrow: false,
    role: "mtttooltip",
    showOnCreate: true, // Ensure the tooltip is always visible
    hideOnClick: false, // Prevent hiding on outside click
    appendTo: () => getTooltipLayer(img, zIndex),
    maxWidth: `${tooltipWidth}px`, // Set tooltip width dynamically
    popperOptions: {
      modifiers: [
        {
          name: "flip",
          options: {
            fallbackPlacements: [],
          },
        },
        {
          name: "preventOverflow",
          options: {
            altAxis: false,
            tether: false,
          },
        },
        {
          name: "offset",
          options: {
            offset: [0, 0], // center aligned, no shift
          },
        },
      ],
    },
  });

  // Make the tooltip transparent when mouse enters the tooltip content
  tooltipContent.on("mouseenter", () => {
    instance.setProps({
      theme: "transparent", // Apply a transparent theme
    });
    tooltipContent.css("opacity", 0.0); // Reduce opacity
  });

  // Restore the tooltip visibility when mouse leaves the tooltip content
  tooltipContent.on("mouseleave", () => {
    instance.setProps({
      theme: "ocr", // Restore the original theme
    });
    tooltipContent.css("opacity", 1); // Restore opacity
  });

  instance.popper.classList.add("notranslate");

  const placeTarget = () => {
    const { left, top, width, height } = calculateImgSegBoxSize(
      img,
      textBox["bbox"]
    );
    tooltipTarget.css({
      left: `${left}px`,
      top: `${top + height * 0.7}px`,
      width: `${width}px`,
    });
    instance.popperInstance?.update();
  };
  placeTarget();
  $(window).on("resize", placeTarget);
  textBox.remove = () => {
    $(window).off("resize", placeTarget);
    instance.destroy();
    tooltipTarget.remove();
  };
  overlayCleanups.push(textBox.remove);
  watchRemovedImages();
}

// A layer drawn over the page (reader, lightbox, modal with a high z-index)
// hides a tooltip on body, so the tooltip goes inside the outermost such layer
// around the image, where it stacks above the image it belongs to. A layer
// below the tooltip's z-index can not hide it, and might clip it (overflow).
export function getTooltipLayer(img, zIndex = 100000) {
  var layer = document.body;
  for (var e = img.parentElement; e && e !== document.body; e = e.parentElement) {
    var style = getComputedStyle(e);
    if (style.position !== "static" && Number(style.zIndex) >= zIndex) {
      layer = e;
    }
  }
  return layer;
}

// A page that drops the image (or its parent) would leave the tooltip without
// a place, and it falls to the top left corner. Remove it with the image.
function watchRemovedImages() {
  overlayObserver ??= new MutationObserver(() => {
    for (var key in ocrHistory) {
      if (!ocrHistory[key].isConnected) {
        ocrResultHistory[key]?.forEach((textBox) => textBox.remove?.());
        delete ocrResultHistory[key];
        delete ocrHistory[key]; // read again if the page shows it again
      }
    }
  });
  overlayObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}

function getTextBoxList(ocrData) {
  var textBoxList = [];
  for (var ocrDataItem of ocrData) {
    var { data } = ocrDataItem;
    for (var block of data.blocks) {
      // for (var paragraph of block.paragraphs) {
      var text = filterOcrText(block["text"]);
      text = TextUtil.filterWord(text); //filter out one that is url,over 1000length,no normal char
      text = removeCjkSpace(text);

      // console.log(text);
      //if string contains only whitespace, skip
      if (/^\s*$/.test(text) || text.length < 2 || block["confidence"] < 70) {
        continue;
      }

      block["confidence"] = parseInt(block["confidence"]);
      block["text"] = text;
      textBoxList.push(block);
      // }
    }
  }
  return textBoxList;
}

// lines of Japanese and Chinese are cut inside a word, a space there breaks it
export function removeCjkSpace(text) {
  return text.replace(
    /([\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー、。！？])\s+|\s+(?=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー、。！？])/gu,
    "$1"
  );
}

function getBboxSize(bbox) {
  return (bbox["x1"] - bbox["x0"]) * (bbox["y1"] - bbox["y0"]);
}
function calculateImgSegBoxSize(img, bbox) {
  const offsetLeft = img.offsetLeft;
  const offsetTop = img.offsetTop;
  const { width: imgWidth, height: imgHeight } = canvasInfos.get(img) || {
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
  const widthRatio = img.offsetWidth / imgWidth;
  const heightRatio = img.offsetHeight / imgHeight;
  const x = widthRatio * bbox["x0"];
  const y = heightRatio * bbox["y0"];
  const w = widthRatio * (bbox["x1"] - bbox["x0"]);
  const h = heightRatio * (bbox["y1"] - bbox["y0"]);
  const left = offsetLeft + x;
  const top = offsetTop + y;

  return { left, top, width: w, height: h };
}

function filterOcrText(text) {
  return text.replace(
    /[`・〉«¢~「」〃ゝゞヽヾ●▲♩ヽ÷①↓®▽■◆『£〆∴∞▼™↑←~@#$%^&“*()_|+\-=;…【】:'"<>\{\}\[\]\\\/]/gi,
    ""
  ); //remove special char
}

//  remove ocr ==================
function removeOcrBlock() {
  overlayCleanups.forEach((cleanup) => cleanup());
  overlayCleanups = [];
}
// also stops the worker of a failed load
function resetOcrFrame() {
  // switching the window must not kill an ocr that is still running
  if (!runningRegionOcr && !readingKeys.size) {
    removeOcrIFrame();
  }
}
function removeOcrIFrame() {
  for (let key in iFrames) {
    iFrames[key].frame.remove();
  }
  iFrames = {};
  pendingRequests.forEach((cancel) => cancel());
}

// set style ==============
// readers often cover the image with a layer, and the cursor comes from the
// element on top, so the wait cursor goes on that one too
var waitCursors = new Map(); // element -> its own cursor before
function makeLoadingMouseStyle(ele, x, y) {
  // our tooltip container follows the mouse, so it is skipped
  var top = document
    .elementsFromPoint(x, y)
    .find((el) => !el.closest("#mttContainer, [data-tippy-root], [data-mtt]"));
  for (var target of [ele, top]) {
    if (target && !waitCursors.has(target)) {
      waitCursors.set(target, target.style.cursor);
      target.style.cursor = "wait";
    }
  }
}
function makeNormalMouseStyle() {
  // shortcut: every wait cursor clears when one image is done; keep one set per image if several read at once
  waitCursors.forEach((cursor, target) => (target.style.cursor = cursor));
  waitCursors.clear();
}

async function translateOcrText(text) {
  return await util.requestTranslate(
    text,
    setting["translateSource"],
    setting["translateTarget"],
    setting["translateReverseTarget"]
  );
}

// Recognize text from a cropped viewport region data URL (Region / Snipping OCR)
export async function recognizeBase64Region(base64Url, currentSetting) {
  if (!base64Url) return "";
  setting = currentSetting;
  const lang = setting["ocrLang"] || "eng";
  runningRegionOcr++;
  let res;
  try {
    await prepareOcr();
    const mainUrl = "region-" + Date.now();
    res = await requestPaddleOcr(mainUrl, lang, base64Url);
    if (!res) {
      throw new Error("ocr failed");
    }
    runningRegionOcr--;
  } catch (err) {
    runningRegionOcr--;
    resetOcrFrame();
    throw err;
  }
  const lines = [];
  for (const item of res?.ocrData || []) {
    const blocks = item?.data?.blocks || [];
    for (const block of blocks) {
      const cleaned = (block?.text || "").trim();
      if (cleaned) lines.push(cleaned);
    }
    if (!blocks.length && item?.data?.text) {
      const cleaned = item.data.text.trim();
      if (cleaned) lines.push(cleaned);
    }
  }
  return lines.join("\n").trim();
}
