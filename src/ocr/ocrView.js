import $ from "jquery";
import delay from "delay";

import * as util from "/src/util";
import TextUtil from "/src/util/text_util.js";
import tippy, { sticky, hideAll } from "tippy.js";
import { getRtlDir } from "/src/util/lang.js";
import * as i18n from "/src/util/i18n.js";

var ocrHistory = {};
var iFrames = {};
var ocrResultHistory = {}; // store ocr result to avoid duplicate request
var setting;
var ocrFrameName = "ocrFrame";
// var ocrFrameName="ocrFrameDebug"
var requestTimeout = 1000 * 180;
var pendingRequests = new Set();
var overlayCleanups = [];
var runningRegionOcr = 0;
var ocrNotice;
var ocrNoticeTimer;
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
  if( !img ||  ocrHistory[img?.src]) {
    return;
  }
  setting = currentSetting;
  ocrHistory[img.src] = img;
  ocrResultHistory[img.src] = [];
  var lang = setting["ocrLang"];
  makeLoadingMouseStyle(img);

  try {
    await runImageOcr(img, lang);
  } catch (err) {
    console.log(err);
    resetOcrFrame();
    // let the user try the same image again, but not on every mouse move
    var history = ocrHistory;
    setTimeout(() => delete history[img.src], 3000);
  } finally {
    makeNormalMouseStyle(img);
  }
}

async function runImageOcr(img, lang) {
  //init env, load iframe and image
  // var start = new Date().getTime();
  var base64Url = (
    await Promise.all([
      getBase64Image(img.src),
      initOCRIframe().then(() => {
        if (setting["ocrEngine"] !== "paddle") {
          initOCRLibrary(lang);
        }
      }),
    ])
  )[0];
  // console.log("Execution time: " + (new Date().getTime() - start));

  var res = await requestPaddleOcr(img.src, lang, base64Url);
  if (res) {
    showOcrData(img, res.ocrData, 1);
    return;
  }

  // auto: tesseract finds the text, large/dark/bright see enhanceImage
  // bbox: opencv finds the text
  var modeList = [
    "auto",
    "auto_large",
    "auto_dark",
    "bbox_small",
    "bbox",
    "bbox_white_useOpencvImg",
  ];
  // white letters over a photo, vertical text (manga) gains nothing from it
  if (!lang.includes("vert")) {
    modeList.push("auto_bright");
  }
  await Promise.all(
    modeList.map((mode) => processOcr(img, lang, base64Url, mode))
  );
}

export function removeAllOcrEnv() {
  for (var key in ocrHistory) {
    makeNormalMouseStyle(ocrHistory[key]);
  }
  resetOcrFrame();
  if (!runningRegionOcr) {
    hideOcrNotice();
  }
  removeOcrBlock();
  ocrHistory = {};
  hideAll({ duration: 0 });
  ocrResultHistory = {};
}

async function processOcr(img, lang, base64Url, mode) {
  var mainUrl = img.src;
  if (!base64Url) {
    return;
  }
  var ratio = 1;
  var bboxList = [[]];
  // OCR process with opencv, then display
  if (mode.includes("bbox")) {
    // console.time("OCR Process with OpenCV"+mode);
    var { bboxList, base64Url, ratio } = await requestSegmentBox(
      mainUrl,
      lang,
      base64Url,
      mode
    );
    // console.timeEnd("OCR Process with OpenCV"+mode);
  }

  await Promise.all(
    bboxList.map(async (bbox) => {
      var res = await requestOcr(mainUrl, lang, [bbox], base64Url, mode);
      showOcrData(img, res.ocrData, res.ratio || ratio);
    })
  );
}


// create ocr==================
async function initOCRIframe() {
  await createIframe(ocrFrameName, "/ocr.html");
}
async function initOCRLibrary(lang) {
  // warm up only, a failure shows up in the ocr request itself
  requestOcrInit(lang, "auto").catch(() => {});
  requestOcrInit(lang, "bbox").catch(() => {});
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
async function requestSegmentBox(mainUrl, lang, base64Url, mode) {
  return await postMessage({ type: "segmentBox", mainUrl, lang, base64Url, mode });
}

async function requestOcr(mainUrl, lang, bboxList, base64Url, mode) {
  var res = await postMessage({
    type: "ocr",
    mainUrl,
    lang,
    bboxList,
    base64Url,
    mode,
  });
  if (res.type === "ocrLoadFail") {
    throw new Error("ocr language data could not be loaded");
  }
  return res;
}

// PaddleOCR finds the text lines by itself, so no opencv boxes are needed.
// Returns nothing when tesseract has to do the job.
async function requestPaddleOcr(mainUrl, lang, base64Url) {
  if (setting["ocrEngine"] !== "paddle" || !base64Url) {
    return;
  }
  var type;
  try {
    var res = await postMessage(
      { type: "ocr", mainUrl, lang, base64Url, mode: "paddle" },
      ({ loaded, total }) =>
        showOcrNotice(
          (i18n.getMessage("Downloading_OCR_Model") ||
            "Downloading PaddleOCR model...") +
            ` ${Math.floor((loaded / total) * 100)}%`
        )
    );
    type = res.type;
  } catch (err) {
    if (err.message === "ocr canceled") {
      throw err;
    }
    console.log(err);
  }
  if (type === "ocrSuccess") {
    hideOcrNotice();
    return res;
  }
  showOcrNotice(
    type === "ocrUnsupported"
      ? i18n.getMessage("OCR_Language_Unsupported") ||
          "PaddleOCR does not support this OCR language. Using Tesseract."
      : i18n.getMessage("OCR_Engine_Failed") ||
          "PaddleOCR could not be used. Using Tesseract.",
    5000
  );
}

function showOcrNotice(text, duration) {
  if (!ocrNotice) {
    ocrNotice = $("<div/>", {
      class: "notranslate",
      role: "status",
      css: {
        position: "fixed",
        bottom: "16px",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 2147483647,
        padding: "6px 14px",
        borderRadius: "8px",
        background: "rgba(15, 23, 42, 0.9)",
        color: "#fff",
        font: "500 13px/1.4 system-ui, sans-serif",
        pointerEvents: "none",
      },
    }).appendTo(document.documentElement);
  }
  ocrNotice.text(text);
  clearTimeout(ocrNoticeTimer);
  if (duration) {
    ocrNoticeTimer = setTimeout(hideOcrNotice, duration);
  }
}

function hideOcrNotice() {
  clearTimeout(ocrNoticeTimer);
  ocrNotice?.remove();
  ocrNotice = null;
}

async function requestOcrInit(lang, mode) {
  return await postMessage({ type: "init", lang, mode });
}

// The request is addressed to the extension origin, so it is dropped if the page
// swapped the frame, and the answer comes back on a port the page never sees.
function postMessage(data, onProgress) {
  return new Promise((resolve, reject) => {
    var { port1, port2 } = new MessageChannel();
    var finish = (settle, value) => {
      clearTimeout(timer);
      pendingRequests.delete(cancel);
      port1.close();
      settle(value);
    };
    var cancel = () => finish(reject, new Error("ocr canceled"));
    var expire = () => finish(reject, new Error("ocr timeout"));
    var timer = setTimeout(expire, requestTimeout);
    pendingRequests.add(cancel);
    port1.onmessage = (e) => {
      if (e.data.type === "ocrProgress") {
        clearTimeout(timer);
        timer = setTimeout(expire, requestTimeout);
        onProgress(e.data);
        return;
      }
      finish(resolve, e.data);
    };
    try {
      iFrames[ocrFrameName].frame.contentWindow.postMessage(
        data,
        new URL(util.getUrlExt("/")).origin,
        [port2]
      );
    } catch (err) {
      cancel();
    }
  });
}

async function getBase64Image(url) {
  var base64Url = await util.getBase64(url); //load from tab
  if (!base64Url) {
    var { base64Url } = await util.requestBase64(url); //load from background
  }
  return base64Url;
}

// show ocr result ==============================
async function showOcrData(img, ocrData, ratio) {
  var textBoxList = getTextBoxList(ocrData);
  textBoxList.forEach((textBox) => adjustTextBoxBbox(textBox, ratio));

  showTooltipBoxes(img, textBoxList);
}

async function showTooltipBoxes(img, textBoxList) {
  if (!ocrResultHistory[img.src]) {
    return; // ocr was reset meanwhile
  }
  var filteredTextBoxList = filterDuplicateOcr(
    ocrResultHistory[img.src],
    textBoxList
  );

  for (var textBox of filteredTextBoxList) {
    var { targetText, targetLang, isBroken } =
      (await translateWithOCRVendor(textBox["text"])) || {};
    var history = ocrResultHistory[img.src];
    if (!history?.includes(textBox)) {
      return; // ocr was reset while translating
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

function addTooltipBox(img, textBox, text, targetLang) {
  // Create a tooltip element using Tippy.js
  var zIndex = 100000 + textBox["text"].length +textBox["confidence"]; // Adjust z-index based on text length
  var tooltipWidth = Math.max(
    200,
    textBox["bbox"]["x1"] - textBox["bbox"]["x0"]
  );
  const { left, top, width, height } = calculateImgSegBoxSize(
    img,
    textBox["bbox"]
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
      left: `${left}px`,
      top: `${top + height * 0.7}px`,
      width: `${width}px`,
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

  const onResize = () => {
    const { left, top, width, height } = calculateImgSegBoxSize(
      img,
      textBox["bbox"]
    );
    tooltipTarget.css({
      left: `${left}px`,
      top: `${top + height * 0.7}px`,
      width: `${width}px`,
      height: `1px`,
    });
  };
  $(window).on("resize", onResize);
  textBox.remove = () => {
    $(window).off("resize", onResize);
    instance.destroy();
    tooltipTarget.remove();
  };
  overlayCleanups.push(textBox.remove);
}

function getTextBoxList(ocrData) {
  var textBoxList = [];
  for (var ocrDataItem of ocrData) {
    var { data } = ocrDataItem;
    for (var block of data.blocks) {
      // for (var paragraph of block.paragraphs) {
      var text = filterOcrText(block["text"]);
      text = TextUtil.filterWord(text); //filter out one that is url,over 1000length,no normal char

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

function getBboxSize(bbox) {
  return (bbox["x1"] - bbox["x0"]) * (bbox["y1"] - bbox["y0"]);
}
function calculateImgSegBoxSize(img, bbox) {
  const offsetLeft = img.offsetLeft;
  const offsetTop = img.offsetTop;
  const widthRatio = img.offsetWidth / img.naturalWidth;
  const heightRatio = img.offsetHeight / img.naturalHeight;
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
// also stops the workers of a failed load, which tesseract gives no handle to
function resetOcrFrame() {
  // switching the window must not kill a region ocr that is still running
  if (!runningRegionOcr) {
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
function makeLoadingMouseStyle(ele) {
  ele.style.cursor = "wait"; //show mouse loading
}
function makeNormalMouseStyle(ele) {
  ele.style.cursor = "";
}

async function translateWithOCRVendor(text) {
  var translatorVendor = setting["translatorVendor"];
  if (translatorVendor !== "bing" && translatorVendor !== "google") {
    translatorVendor = "google";
  }

  return await util.requestTranslate(
    text,
    setting["translateSource"],
    setting["translateTarget"],
    setting["translateReverseTarget"],
    translatorVendor
  );
}

// A clean region is read once; an unsure result is read again in other ways
async function requestRegionOcr(mainUrl, lang, base64Url) {
  var best = await requestOcr(mainUrl, lang, [[]], base64Url, "auto");
  for (var mode of ["auto_large", "auto_dark", "auto_bright"]) {
    if (getConfidence(best) >= 90) {
      break;
    }
    var res = await requestOcr(mainUrl, lang, [[]], base64Url, mode);
    if (getConfidence(res) > getConfidence(best)) {
      best = res;
    }
  }
  return best;
}

export function getConfidence(res) {
  var blocks = (res.ocrData || []).flatMap(({ data }) => data?.blocks || []);
  var length = 0;
  var sum = 0;
  for (var { text, confidence } of blocks) {
    length += text.trim().length;
    sum += text.trim().length * confidence;
  }
  return length ? sum / length : 0;
}

// Recognize text from a cropped viewport region data URL (Region / Snipping OCR)
export async function recognizeBase64Region(base64Url, currentSetting) {
  if (!base64Url) return "";
  setting = currentSetting;
  const lang = setting["ocrLang"] || "eng";
  runningRegionOcr++;
  let res;
  try {
    await initOCRIframe();
    const mainUrl = "region-" + Date.now();
    res =
      (await requestPaddleOcr(mainUrl, lang, base64Url)) ||
      (await requestRegionOcr(mainUrl, lang, base64Url));
    if (res.type === "ocrFail") {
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
