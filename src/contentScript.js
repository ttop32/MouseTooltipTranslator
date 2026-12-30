// inject translation tooltip based on user text hover event
//it gets translation and tts from background.js
//intercept pdf url
import $ from "jquery";
import tippy, { sticky } from "tippy.js";
import matchUrl from "match-url-wildcard";
import delay from "delay";
import browser from "webextension-polyfill";
import TextUtil from "/src/util/text_util.js";
import SettingUtil from "/src/util/setting_util.js";
import { getRtlDir } from "/src/util/lang.js";

import {
  enableSelectionEndEvent,
  getSelectionText,
} from "/src/event/selection";
import {
  enableMouseoverTextEvent,
  getNextExpandedRange,
  getFirstExpandedRangeInDoc,
  getMouseoverText,
  forceTriggerMouseoverText,
  updateMouseoverDelay,
} from "/src/event/mouseover";
import * as util from "/src/util";
import * as dom_util from "/src/util/dom";
import {
  refreshSavedWordHighlight,
  cleanupSavedWordHighlight,
} from "/src/event/savedHighlight.js";
import {
  togglePageTranslate,
  cleanupPageTranslate,
} from "/src/event/pageTranslate.js";

import * as ocrView from "/src/ocr/ocrView.js";
import {
  startRegionOcr,
  cancelRegionOcr,
  closeRegionOcrResult,
} from "/src/ocr/regionOcr.js";
import {
  showAutoReaderBar,
  updateAutoReaderBar,
  hideAutoReaderBar,
} from "/src/event/autoReaderBar.js";
import { isComboShortcut, matchShortcutEvent } from "/src/util/shortcut.js";
import subtitle from "/src/subtitle/subtitle.js";
import {
  langListOpposite,
  getLocalizedLangName,
  isRedundantTranslation,
  isLangExcluded,
  normalizeLangCode,
} from "/src/util/lang.js";
import * as speech from "/src/speech";

//init environment var======================================================================\
var setting;
var tooltip;
var style;
var styleSubtitle;
var tooltipContainer;
var tooltipContainerEle;

var clientX = 0;
var clientY = 0;
var mouseTarget = null;
var mouseMoved = false;
var mouseMovedCount = 0;
var keyDownList = { always: true }; //use key down for enable translation partially
var keyBindings = new Map();
var comboBindings = []; // [{ binding, action }] // (#352) building a reverse-lookup map
var keyDownDoublePress = {};
var keyDownPressTime = {};
var keyPhysicalHeld = {}; //track physical hold to debounce auto-repeat for toggle-mode keys (#321)
var mouseKeyMap = ["ClickLeft", "ClickMiddle", "ClickRight"];

var destructionEvent = "destructmyextension_MouseTooltipTranslator"; // + chrome.runtime.id;
const controller = new AbortController();
const { signal } = controller;

var selectedText = "";
var prevSelected = "";
var hoveredData = {};
var stagedText = null;
var prevTooltipText = "";
var lastTooltipData = null;
var isAutoReaderRunning = false;
var isStopAutoReaderOn = false;
// arrow-key navigation for the read-aloud (#180): a trail of read ranges + a
// pending jump requested by the arrow keys.
var autoReaderHistory = [];
var autoReaderPos = -1;
var autoReaderPending = null; // "next" | "prev" | null
var autoReaderRange = null; // range being read
var autoReaderLangs = []; // languages being spoken, for the speed control
var autoReaderDone = null; // resolves when the running read-aloud has ended
var autoReaderStartId = 0;
var isTooltipStarted = false;
var isSiteExcluded = false; // the exclude / white list blocks this page
var frameTabUrl = null; // url of the tab, asked once by an iframe
var extensionDisabled = false; // session on/off toggled by keyToggleEnable (#126)
var isTranslatingWriting = false; // re-entrancy guard for the writing-translate hotkey (#75)

var tooltipRemoveTimeoutId = "";
var tooltipRemoveTime = 3000;
var autoReaderScrollTime = 400;
var autoReaderMaxLength = 5000; // a tooltip is limited to 1000 chars, reading is not
var bookFusionActiveIframe = null;

var listenText = "";

// (#354) AltGr on international layouts arrives as a phantom ControlLeft keydown
// immediately followed by AltRight. The phantom can't be told from a real Left
// Ctrl on the ControlLeft event alone, so handleKeydown briefly DEFERS acting on
// a ControlLeft; the paired AltRight (carrying the AltGraph modifier) cancels it.
// The handler only arms this timer and returns, so the paired AltRight is
// processed well inside the window.
const CTRL_VERIFICATION_DELAY = 20;
var isComboSpeechOn = false;
var pendingControlLeftTimer = null;
//tooltip core======================================================================

(async function initMouseTooltipTranslator() {
  try {
    injectGoogleDocAnnotation(); //check google doc and add annotation env var
    bindBookFusionIframe(); // bridge bookfusion iframe events
    loadDestructor(); //remove previous tooltip script
    if (util.isIframe()) {
      frameTabUrl = await util.getTabUrl();
    }
    await getSetting(); //load setting
    await updateSiteExclusion();
  } catch (error) {
    console.log(error);
  }
})();

// start once the page is allowed; a later exclusion only mutes it
async function updateSiteExclusion() {
  isSiteExcluded = !!checkExcludeUrl();
  if (!isSiteExcluded) {
    await startTooltip();
  } else if (isTooltipStarted) {
    resetTooltipStatus();
    killAutoReader();
    cleanupPageTranslate();
    cleanupSavedWordHighlight();
  }
}

async function startTooltip() {
  if (isTooltipStarted || signal.aborted) {
    return;
  }
  isTooltipStarted = true;
  try {
    await dom_util.waitJquery(); //wait jquery load
    // If this is a web PDF we hijack it into our viewer (document is rewritten
    // to host the viewer iframe). The viewer loads its own contentScript.js, so
    // this throwaway wrapper document needs none of the tooltip env below —
    // stop init here to avoid injecting a second, useless tooltip stack onto it.
    if (await detectPDF()) return; //check current page is pdf
    checkVideo(); // check  video  site for subtitle
    checkGoogleDocs(); // check google doc
    addElementEnv(); //add tooltip container
    applyStyleSetting(); //add tooltip style
    addMsgListener(); // get background listener for copy request
    loadEventListener(); //load event listener to detect mouse move
    loadSpeechRecognition();
    startMouseoverDetector(); // start current mouseover text detector
    startTextSelectDetector(); // start current text select detector
    refreshSavedWordHighlight(setting); // highlight saved words (enabled groups only)
  } catch (error) {
    console.log(error);
  }
}

//determineTooltipShowHide based on hover, check mouse over word on every 700ms
function startMouseoverDetector() {
  enableMouseoverTextEvent(window, setting, () => keyDownList, signal);
  addEventHandler("mouseoverText", stageTooltipTextHover);
}

//determineTooltipShowHide based on selection
function startTextSelectDetector() {
  if (!util.isBookFusion()) {
    enableSelectionEndEvent(window, setting["tooltipEventInterval"], signal); //set mouse drag text selection event
  }
  addEventHandler("selectionEnd", stageTooltipTextSelect);
}

function stageTooltipTextHover(event, useEvent = true, resetStaged = false) {
  if (resetStaged) {
    stagedText = null;
  }
  hoveredData = useEvent ? event?.mouseoverText : hoveredData;
  // if mouseover detect setting is on and
  // if no selected text
  if (
    setting["translateWhen"].includes("mouseover") &&
    hoveredData &&
    !isOtherServiceActive(false, true) &&
    !isTooltipSuppressedWhileWriting()
  ) {
    var { mouseoverText, mouseoverRange } = hoveredData;
    stageTooltipText(mouseoverText, "mouseover", mouseoverRange);
  }
}

// #186: optionally suppress the mouseover tooltip while the user is typing in an
// input / textarea / contenteditable, so it doesn't obscure what they type.
// Google Docs is excluded so translation keeps working there (its editor is a
// contenteditable surface but users still want the tooltip).
function isTooltipSuppressedWhileWriting() {
  return (
    setting["mouseoverWhileWriting"] === "false" &&
    !util.isGoogleDoc() &&
    !!dom_util.getFocusedWritingBox()
  );
}

function stageTooltipTextSelect(event, useEvent = true) {
  // if translate on selection is enabled
  if (
    setting["translateWhen"].includes("select") &&
    !isOtherServiceActive(true)
  ) {
    prevSelected = selectedText;
    selectedText = useEvent ? event?.selectedText : selectedText;
    // A sentence dragged across multiple lines (especially in the PDF viewer,
    // where getSelection() inserts a newline at every line/span boundary) was
    // sent to the translator split by newlines and came back as two fragments.
    // Collapse whitespace runs (incl. newlines) to a single space so a wrapped
    // sentence is translated — and read aloud — as one flowing sentence.
    var selectText = selectedText?.replace(/\s+/g, " ").trim();
    // A completed selection is explicit interaction with this tab, so mark the
    // mouse as active. Without this a stationary double-click never fires
    // mousemove, and its mousedown already reset mouseMoved=false via the
    // click-to-hide feature (#114), so checkWindowFocus() would block the
    // tooltip and the translation would never appear. A plain click makes no
    // selection (selectText empty) so it stays hidden — click-to-hide preserved.
    if (selectText) {
      mouseMoved = true;
    }
    stageTooltipText(selectText, "select");
  }
}

function isOtherServiceActive(excludeSelect = false, allowDuringAutoReader = false) {
  return (
    listenText ||
    (isAutoReaderRunning && !allowDuringAutoReader) ||
    (!excludeSelect && selectedText)
  );
}

// #36: skip translating text that matches the user's exclude regex (e.g. pure
// numbers, URLs). Compile lazily and cache; an invalid pattern is ignored.
var excludeRegexCache = { src: null, re: null };
function isExcludedByRegex(text) {
  var src = setting["translateExcludeRegex"];
  if (!src || !text) {
    return false;
  }
  if (excludeRegexCache.src !== src) {
    excludeRegexCache.src = src;
    try {
      excludeRegexCache.re = new RegExp(src);
    } catch (e) {
      excludeRegexCache.re = null; // invalid regex -> never excludes
    }
  }
  return excludeRegexCache.re ? excludeRegexCache.re.test(text) : false;
}

//process detected word
async function stageTooltipText(text, actionType, range) {
  var isTtsOn =
    isActionActive("TTSWhen") ||
    (setting["TTSWhen"] == "select" && actionType == "select");
  var isTtsSwap = keyDownDoublePress[setting["TTSWhen"]];
  var useSecondary =
    setting["keySecondaryLang"] != "null" &&
    isActionActive("keySecondaryLang") &&
    setting["translateTarget2"] != "null";
  var isTooltipOn = isActionActive("showTooltipWhen") || useSecondary;
  var timestamp = Number(Date.now());

  // skip if mouse target is tooltip or no text, if no new word or  tab is not activated
  // hide tooltip, if  no text
  // if tooltip is off, hide tooltip
  if (
    extensionDisabled ||
    !checkWindowFocus() ||
    checkMouseTargetIsTooltip() ||
    stagedText == text ||
    !util.isExtensionOnline() ||
    (selectedText == prevSelected && !text && actionType == "select") //prevent select flicker
  ) {
    return;
  } else if (!text) {
    if (setting["tooltipStickyBox"] === "true" && tooltip?.state?.isVisible) {
      return;
    }
    stagedText = text;
    hideTooltip(false, isAutoReaderRunning);
    return;
  } else if (!isTooltipOn && !isTtsOn) {
    hideTooltip(false, isAutoReaderRunning);
    return;
  } else if (!isTooltipOn) {
    hideTooltip(false, isAutoReaderRunning);
  }


  // skip translation for text matching the user's exclude regex (#36)
  if (isExcludedByRegex(text)) {
    stagedText = text;
    hideTooltip(false, isAutoReaderRunning);
    return;
  }

  //stage current processing word
  stagedText = text;
  var translateTarget = useSecondary
    ? setting["translateTarget2"]
    : setting["translateTarget"];
  var translation = util.requestTranslate(
    text,
    setting["translateSource"],
    translateTarget,
    setting["translateReverseTarget"]
  );
  var isSourceTts = isTtsOn && !readsTranslatedText(isTtsSwap);
  if (isSourceTts) {
    // the original text can be read without waiting for the translator (#391)
    readSourceText(text, translation, translateTarget, timestamp);
  }
  var translatedData = (await translation) || {};
  var { targetText, sourceLang, targetLang } = translatedData;

  // if translation is not recent one, do not update
  //if translated text is empty, hide tooltip
  if (stagedText != text) {
    return;
  } else if (
    !targetText ||
    isRedundantTranslation(text, targetText, sourceLang, targetLang) ||
    isLangExcluded(setting["langExcludeList"], sourceLang)
  ) {
    hideTooltip(false, isAutoReaderRunning);
    return;
  }

  //if tooltip is on or activation key is pressed, show tooltip
  if (isTooltipOn) {
    handleTooltip(text, translatedData, actionType, range);
  }
  //if use_tts is on or activation key is pressed, do tts
  if (!isTtsOn || isSourceTts) {
    return;
  }
  if (!translatedData.isBroken) {
    handleTTS(
      text,
      sourceLang,
      targetText,
      targetLang,
      timestamp,
      false,
      isTtsSwap
    );
  } else if (/source/.test(setting["voiceTarget"])) {
    readSourceText(text, translation, translateTarget, timestamp);
  }
}

// true when the speech needs the translated text
function readsTranslatedText(isTtsSwap) {
  var voiceTarget = setting["voiceTarget"];
  return (
    voiceTarget == "sourcetarget" ||
    voiceTarget == "targetsource" ||
    (isTtsSwap ? voiceTarget == "source" : voiceTarget == "target")
  );
}

async function readSourceText(text, translation, targetLang, timestamp) {
  var lang = await getReadingLang(text, translation);
  if (
    stagedText != text ||
    isLangExcluded(setting["langExcludeList"], lang) ||
    (setting["translateReverseTarget"] == "null" &&
      isRedundantTranslation(text, text, lang, targetLang))
  ) {
    return;
  }
  handleTTS(text, lang, text, lang, timestamp, false, false, "source");
}

// language to read the original text in, without depending on the translator
async function getReadingLang(text, translation) {
  if (setting["translateSource"] != "auto") {
    return setting["translateSource"];
  }
  // the translator knows best, so give it a moment. The browser guesses short
  // latin words wrong ("hello" -> sr): wait longer, then trust the page language.
  var isShortLatin =
    text.length < 20 && /^[\p{Script=Latin}\P{L}]+$/u.test(text);
  var translated = await Promise.race([
    translation,
    delay(isShortLatin ? 1000 : 300),
  ]);
  if (translated?.sourceLang && !translated.isBroken) {
    return translated.sourceLang;
  }
  if (isShortLatin && document.documentElement.lang) {
    return normalizeLangCode(document.documentElement.lang);
  }
  var lang = await util.detectLangBrowser(text);
  return lang && lang != "und" ? normalizeLangCode(lang) : "auto";
}

async function handleTTS(
  text,
  sourceLang,
  targetText,
  targetLang,
  timestamp,
  noInterrupt,
  isTtsSwap,
  voiceTarget
) {
  //kill auto reader if tts is on
  util.requestKillAutoReaderTabs(true);
  if (isAutoReaderRunning) {
    // its stop would also cancel a speech requested before it
    await killAutoReader();
    timestamp = Date.now();
  }
  await delay(50);
  //tts
  callTTS(
    text,
    sourceLang,
    targetText,
    targetLang,
    timestamp,
    noInterrupt,
    isTtsSwap,
    voiceTarget
  );
}

// apply the user's "from=>to" lines to text before speaking it (#369)
function applyTtsReplace(text) {
  var rules = String(setting["ttsReplaceList"] || "").split(/\r?\n/);
  for (var rule of rules) {
    var i = rule.indexOf("=>");
    if (i > 0 && text) {
      text = text.split(rule.slice(0, i)).join(rule.slice(i + 2));
    }
  }
  return text;
}

async function callTTS(
  text,
  sourceLang,
  targetText,
  targetLang,
  timestamp,
  noInterrupt,
  isTtsSwap,
  voiceTarget
) {
  text = applyTtsReplace(text);
  targetText = applyTtsReplace(targetText);
  if (voiceTarget) {
    await util.sendMessage({
      type: "tts",
      data: {
        sourceText: text,
        sourceLang,
        targetText,
        targetLang,
        voiceTarget,
        timestamp: timestamp + 100,
        noInterrupt,
      },
    });
    return;
  }
  if (isTtsSwap) {
    await util.requestTTS(
      targetText,
      targetLang,
      text,
      sourceLang,
      timestamp + 100,
      noInterrupt
    );
    return;
  }
  await util.requestTTS(
    text,
    sourceLang,
    targetText,
    targetLang,
    timestamp + 100,
    noInterrupt
  );
}

function checkMouseTargetIsTooltip() {
  try {
    return $(tooltip?.popper)?.get(0)?.contains(mouseTarget);
  } catch (error) {
    return false;
  }
}

//tooltip show hide logic=========================================================
function showTooltip(text, preserveAutoReaderHighlight = false) {
  var isNewText = prevTooltipText != text;
  if (isNewText) {
    hideTooltip(true, preserveAutoReaderHighlight);
  }
  prevTooltipText = text;
  cancelRemoveTooltipContainer();
  checkTooltipContainerInit();
  if (isNewText) {
    setTooltipPosition(clientX, clientY, true);
  }
  tooltip?.setContent(text);
  tooltip?.show();
}

function hideTooltip(resetAll = false, preserveAutoReaderHighlight = false) {
  tooltip?.hide();
  hideHighlight(preserveAutoReaderHighlight);
  removeTooltipContainer();
}

function removeTooltipContainer() {
  cancelRemoveTooltipContainer();
  tooltipRemoveTimeoutId = setTimeout(() => {
    tooltipContainer?.remove();
  }, tooltipRemoveTime);
}

function cancelRemoveTooltipContainer() {
  clearTimeout(tooltipRemoveTimeoutId);
}

function checkTooltipContainerInit() {
  checkTooltipContainer();
  checkStyleContainer();
}
function checkTooltipContainer() {
  const root = getTooltipRoot();
  if (tooltipContainerEle.parentElement !== root) {
    root.appendChild(tooltipContainerEle);
  }
}

function getTooltipRoot() {
  return document.fullscreenElement || document.documentElement;
}

function handleFullscreenChange() {
  checkTooltipContainer();
  if (!tooltip?.state.isVisible || !tooltip.popper) return;

  const isSticky = setting["tooltipPosition"] == "follow";
  const popperRoot = isSticky ? tooltipContainerEle : getTooltipRoot();
  if (tooltip.popper.parentElement !== popperRoot) {
    popperRoot.appendChild(tooltip.popper);
  }
  tooltip.popperInstance?.update();
}

function checkStyleContainer() {
  if (!$("#mttstyle").get(0)) {
    style.appendTo("head");
  }
}

function hideHighlight(checkSkipCase) {
  if (checkSkipCase && isAutoReaderRunning) {
    return;
  }
  $(".mtt-highlight")?.remove();
}

// UI language for localized language names in the tooltip: the user-picked
// extension language (uiLanguage setting), else the browser language
function getUiLangCode() {
  const uiLang = setting?.["uiLanguage"];
  if (uiLang && uiLang !== "auto") return uiLang.replace(/_/g, "-");
  return navigator.language || "en";
}

function handleTooltip(text, translatedData, actionType, range) {
  var { targetText, sourceLang, targetLang, transliteration, dict, imageUrl } =
    translatedData;
  var isShowOriTextOn = setting["tooltipInfoSourceText"] == "true";
  var isShowLangOn = setting["tooltipInfoSourceLanguage"] == "true";
  var isTransliterationOn = setting["tooltipInfoTransliteration"] == "true";
  var tooltipTransliteration = isTransliterationOn ? transliteration : "";
  var tooltipLang = isShowLangOn
    ? getLocalizedLangName(
        sourceLang,
        langListOpposite[sourceLang],
        getUiLangCode()
      )
    : "";
  var tooltipOriText = isShowOriTextOn ? text : "";
  var isDictOn = setting["tooltipWordDictionary"] == "true";
  var dictData = isDictOn ? wrapDict(dict, targetLang) : "";

  var tooltipMainText =
    wrapMainImage(imageUrl) || dictData || wrapMain(targetText, targetLang);
  var tooltipSubText =
    wrapInfoText(tooltipOriText, "i", sourceLang) +
    wrapInfoText(tooltipTransliteration, "b") +
    wrapInfoText(tooltipLang, "sup");
  var tooltipText = tooltipMainText + tooltipSubText;
  lastTooltipData = {
    sourceText: text || "",
    targetText: targetText || "",
    sourceLang: sourceLang || setting["translateSource"],
    targetLang: targetLang || setting["translateTarget"],
  };
  if (setting["tooltipStickyBox"] === "true") {
    tooltipText +=
      '<div class="mtt-tooltip-actions" data-mtt="1" contenteditable="false">' +
      '<button type="button" class="mtt-act-btn" data-mtt-action="copy-target" title="Copy translated text">📋 Copy</button>' +
      '<button type="button" class="mtt-act-btn" data-mtt-action="copy-source" title="Copy original text">📄 Source</button>' +
      '<button type="button" class="mtt-act-btn" data-mtt-action="speak" title="Listen">🔊</button>' +
      '<button type="button" class="mtt-act-btn mtt-act-close" data-mtt-action="close" title="Close">✕</button>' +
      "</div>";
  }

  showTooltip(tooltipText, isAutoReaderRunning);

  util.requestRecordTooltipText(
    text,
    sourceLang,
    targetText,
    targetLang,
    dict,
    actionType
  );
  if (!isAutoReaderRunning) {
    highlightText(range);
  }
}

function wrapMain(targetText, targetLang) {
  if (!targetText) {
    return "";
  }
  return $("<span/>", {
    dir: getRtlDir(targetLang),
    text: targetText,
  }).prop("outerHTML");
}

function wrapDict(dict, targetLang) {
  if (!dict) {
    return "";
  }
  // bold the "part-of-speech:" label at the start of each line. Done per line
  // (not a global string replace) so repeated/substring/definition-embedded
  // labels render correctly for any source (translator dict, Wiktionary, ...).
  var html = dict
    .split("\n")
    .map((line) => {
      var idx = line.indexOf(":");
      if (idx === -1) {
        return $("<span/>", { text: line }).prop("outerHTML");
      }
      return (
        $("<b/>", { text: line.slice(0, idx + 1) }).prop("outerHTML") +
        $("<span/>", { text: line.slice(idx + 1) }).prop("outerHTML")
      );
    })
    .join("\n");
  return $("<span/>", { dir: getRtlDir(targetLang) })
    .html(html)
    .prop("outerHTML");
}

function wrapInfoText(text, type, dirLang = null) {
  if (!text) {
    return "";
  }
  return $(`<${type}/>`, {
    dir: getRtlDir(dirLang),
    text: "\n" + text,
  }).prop("outerHTML");
}

function wrapMainImage(imageUrl) {
  if (!imageUrl) {
    return "";
  }
  return $("<img/>", {
    src: imageUrl,
    class: "mtt-image",
  }).prop("outerHTML");
}

function highlightText(range, force = false) {
  if (!force && (!range || setting["mouseoverHighlightText"] == "false")) {
    return;
  }
  hideHighlight();
  var rects = range.getClientRects();
  rects = util.filterOverlappedRect(rects);
  var adjustX = window.scrollX;
  var adjustY = window.scrollY;
  var scaleX = 1, scaleY = 1;
  if (util.isEbookReader()) {
    var ebookViewerRect = util.getEbookIframe()?.getBoundingClientRect();
    adjustX += ebookViewerRect?.left;
    adjustY += ebookViewerRect?.top;
  } else if (util.isBookFusion() && bookFusionActiveIframe) {
    var bfRect = bookFusionActiveIframe.getBoundingClientRect();
    scaleX = bfRect.width / (bookFusionActiveIframe.offsetWidth || 1);
    scaleY = bfRect.height / (bookFusionActiveIframe.offsetHeight || 1);
    adjustX += bfRect.left;
    adjustY += bfRect.top;
  }

  for (var rect of rects) {
    $("<div/>", {
      class: "mtt-highlight",
      css: {
        position: "absolute",
        left: rect.left * scaleX + adjustX,
        top: rect.top * scaleY + adjustY,
        width: rect.width * scaleX,
        height: rect.height * scaleY,
      },
    }).appendTo(document.documentElement); // body can be an editor's content
  }
}
//Translate Writing feature==========================================================================================
async function translateWriting() {
  //check current focus is write box and hot key pressed
  // if is google doc do not check writing box
  if (!dom_util.getFocusedWritingBox() && !util.isGoogleDoc()) {
    return;
  }
  // ignore re-entrant presses: the flow is async (IME finish + translate +
  // execCommand insert), so a second tap mid-run raced the selection/insert and
  // duplicated or dropped the result, making users tap several times (#75).
  if (isTranslatingWriting) {
    return;
  }
  isTranslatingWriting = true;
  var writingBox = util.getActiveElement();
  try {
    // get writing text
    var writingText = await getWritingText();
    if (!writingText) {
      return;
    }
    // translate
    var { targetText, isBroken } = await util.requestTranslate(
      writingText,
      "auto",
      setting["writingLanguage"],
      setting["translateTarget"]
    );
    //skip no translation or is too late to respond
    if (isBroken || !isStillWriting(writingBox)) {
      return;
    }
    await insertText(targetText);
  } finally {
    isTranslatingWriting = false;
  }
}

// the user may have moved to another box, or clicked the selection away
function isStillWriting(writingBox) {
  return (
    util.isGoogleDoc() ||
    ((util.getActiveElement() == writingBox || !writingBox?.isConnected) &&
      hasSelection())
  );
}

async function getWritingText() {
  // get current selected text,
  if (hasSelection() && getSelectionText()?.trim()) {
    return getSelectionText();
  }
  // if no select, select all to get all
  document.execCommand("selectAll", false, null);
  var text = getSelectionText();
  await makeNonEnglishTypingFinish();
  return text;
}

function hasSelection() {
  return window.getSelection().type != "Caret";
}

async function makeNonEnglishTypingFinish() {
  // IME fix
  //refocus input text to prevent prev remain typing
  await delay(10);
  var ele = util.getActiveElement();
  window.getSelection().removeAllRanges();
  ele?.blur();
  await delay(10);
  ele?.focus();
  await delay(50);
  document.execCommand("selectAll", false, null);
  await delay(50);
}

async function insertText(text) {
  var writingBox = dom_util.getFocusedWritingBox();

  if (!text) {
    return;
  } else if (util.isGoogleDoc()) {
    pasteTextGoogleDoc(text);
  } else if ($(writingBox).is("[spellcheck='true']")) {
    //for discord twitch
    await pasteTextInputBox(text);
    await pasteTextExecCommand(text, false);
  } else {
    //for bard , butterflies.ai
    await pasteTextExecCommand(text);
    await pasteTextInputBox(text, false);
  }
}

async function pasteTextExecCommand(text, firstTry = true) {
  if (!hasSelection() && !firstTry) {
    return;
  }
  // a selection over <p> has two line breaks per paragraph, and each one
  // inserted would become a paragraph of its own
  if (dom_util.getFocusedWritingBox()?.querySelector("p")) {
    text = text.replace(/\n\n/g, "\n");
  }
  document.execCommand("insertText", false, text);
  await delay(300);
}

async function pasteTextInputBox(text, firstTry = true) {
  if (!hasSelection() && !firstTry) {
    return;
  }
  var ele = util.getActiveElement();
  pasteText(ele, text);
  await delay(300);
}

function pasteTextGoogleDoc(text) {
  // https://github.com/matthewsot/docs-plus
  var el = document.getElementsByClassName("docs-texteventtarget-iframe")?.[0];
  el = el.contentDocument.querySelector("[contenteditable=true]");
  pasteText(el, text);
}
function pasteText(ele, text) {
  var clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  var paste = new ClipboardEvent("paste", {
    clipboardData,
    data: text,
    dataType: "text/plain",
    bubbles: true,
    cancelable: true,
  });
  paste.docs_plus_ = true;
  ele.dispatchEvent(paste);
  clipboardData.clearData();
}

// Listener - detect mouse move, key press, mouse press, tab switch==========================================================================================
function loadEventListener() {
  //use mouse position for tooltip position
  addEventHandler("mousemove", handleMousemove);
  addEventHandler("touchstart", handleTouchstart);
  addEventHandler("fullscreenchange", handleFullscreenChange);

  addEventHandler("scroll", () => hideHighlight(true));
  //detect activation hold key pressed
  addEventHandler("keydown", handleKeydown);
  addEventHandler("keyup", handleKeyup);
  addEventHandler("mousedown", handleMouseKeyDown);
  addEventHandler("mouseup", handleMouseKeyUp);
  
  //detect tab switching to reset env
  addEventHandler("blur", (e) => {
    // capture also delivers the blur of every element in the page
    if (e.target === window) {
      resetTooltipStatus();
    }
  });
  addEventHandler("beforeunload", killAutoReader);

  // when the user focuses a rich-text editor, drop our injected container right
  // away so it can't be serialized into the edited HTML / saved by page builders
  // (#102, #115). Google Docs keeps the tooltip, so it is excluded.
  addEventHandler("focusin", () => {
    if (!util.isGoogleDoc() && dom_util.getFocusedWritingBox()) {
      hideTooltip(true);
      tooltipContainer?.remove();
    }
  });
}

function handleMousemove(e) {
  //if mouse moved far distance two times, check as mouse moved
  if (!checkMouseOnceMoved(e.clientX, e.clientY)) {
    setMouseStatus(e);
    return;
  }
  setMouseStatus(e);
  setTooltipPosition(e.clientX, e.clientY);
  ocrView.checkImage(e.clientX, e.clientY, setting, keyDownList);
}

function handleTouchstart(e) {
  mouseMoved = true;
}

function handleKeydown(e) {
  // a page must not press our shortcuts. Keys relayed from an editor / book
  // iframe are ours, and so is everything on an extension page.
  if (!e.isTrusted && !e.isMttRelay && !isExtensionPage()) {
    return;
  }
  // (#354) AltGr's phantom ControlLeft (see the defer at the end of this handler)
  // is cancelled here when its paired AltRight arrives. Guarded by
  // getModifierState("AltGraph") so ONLY a real AltGr cancels the pending Left
  // Ctrl — a deliberate Left Ctrl + (non-AltGr) Right Alt keeps the real press.
  // Runs before the ignoreAltGr early-return so that return can't let the
  // deferred ControlLeft slip through when the option is on.
  if (
    e.code === "AltRight" &&
    pendingControlLeftTimer &&
    e.getModifierState &&
    e.getModifierState("AltGraph")
  ) {
    clearTimeout(pendingControlLeftTimer);
    pendingControlLeftTimer = null;
  }
  // AltGr (right Alt on international layouts: Swiss/German/French/Polish/...) is
  // delivered by the browser as Ctrl+AltRight with getModifierState("AltGraph")
  // true. Typing a special char (@ € { } [ ] \ | ~ ...) then wrongly fired the
  // AltRight-bound writing-translate/select shortcut, highlighting the text twice
  // and inserting spaces (#352). Only skip it when the user opted in: on many
  // layouts AltGr is never actually used to type, so ignoring it unconditionally
  // broke Right Alt as a plain trigger (#353, #354, #355). Off by default = old
  // behavior.
  if (
    setting["ignoreAltGr"] === "true" &&
    e.getModifierState &&
    e.getModifierState("AltGraph")
  ) {
    return;
  }
  // arrow keys navigate the read-aloud while it is running: left/up = previous
  // paragraph, right/down = next. Only captured during reading, so normal page
  // scrolling is unaffected otherwise. (#180)
  if (isAutoReaderRunning && handleAutoReaderKey(e)) {
    return;
  }
  // Ctrl+Shift+0..9 -> save into the group whose shortcut matches.
  // A group's effective key defaults to "CtrlShift<id>" when unset.
  if (e.ctrlKey && e.shiftKey && /^Digit[0-9]$/.test(e.code)) {
    var combo = "CtrlShift" + e.code.replace("Digit", "");
    var group = (setting["wordGroups"] || []).find(
      (g) => (g.key ?? "CtrlShift" + g.id) === combo
    );
    if (group) {
      e.preventDefault();
      util.requestSaveTranslation(group.id);
      return;
    }
  }
  //if user pressed ctrl+f  ctrl+a, hide tooltip
  if (/KeyA|KeyF/.test(e.code) && e.ctrlKey) {
    mouseMoved = false;
    stagedText = null;
    hideTooltip();
  } else if (e.code == "Escape") {
    cancelRegionOcr();
    closeRegionOcrResult();
    if (setting["tooltipStickyBox"] === "true") {
      stagedText = null;
      hideTooltip(true);
    }
    util.requestStopTTS();
    util.requestKillAutoReaderTabs(true);
  } else if (e.key == "HangulMode" || e.key == "Process") {
    return;
  } else if (e.key == "Alt") {
    e.preventDefault(); // prevent alt site unfocus
  }

  // (#354) Defer acting on a ControlLeft press briefly so AltGr's phantom
  // ControlLeft can be cancelled above (by its paired AltRight) before it fires a
  // Ctrl-bound shortcut — the default TTS key is ControlLeft. A real lone Left
  // Ctrl has no AltRight after it, so the timer fires and it registers normally.
  // Only deferred when something is bound to ControlLeft, so an unused Left Ctrl
  // stays instant. We PREVENT here rather than undo later because one-shot Ctrl
  // actions (TTS speak, writing-translate) can't be un-fired after the fact.
  if (e.code === "ControlLeft" && keyBindings.has("ControlLeft")) {
    clearTimeout(pendingControlLeftTimer);
    pendingControlLeftTimer = setTimeout(() => {
      pendingControlLeftTimer = null;
      holdKeydownList("ControlLeft", e.repeat);
    }, CTRL_VERIFICATION_DELAY);
    return;
  }

  // Check combo shortcuts (e.g. Ctrl+Shift+O, Ctrl+Shift+T) first
  for (const item of comboBindings) {
    if (matchShortcutEvent(item.binding, e)) {
      e.preventDefault();
      if (!e.repeat) {
        isComboSpeechOn = item.action == "keySpeechRecognition";
        dispatchAction(item.action);
      }
      return;
    }
  }

  holdKeydownList(e.code, e.repeat);
}

function isExtensionPage() {
  return window.location.origin == new URL(util.getUrlExt("/")).origin;
}

function handleKeyup(e) {
  // hold-to-talk with a combo ends as soon as any of its keys is released
  if (isComboSpeechOn) {
    isComboSpeechOn = false;
    speech.stopSpeechRecognition();
  }
  releaseKeydownList(e.code);
}

function handleMouseKeyDown(e) {
  holdKeydownList(mouseKeyMap[e.button]);
  dismissTooltipOnClick(e); // #114: click dismisses a tooltip that's in the way
}

// #114: a left click hides the current tooltip and keeps it hidden until the
// mouse moves again (reusing the Ctrl+A / Ctrl+F suppression). Skipped when
// left-click is itself the configured tooltip/TTS/secondary trigger so it can't
// fight a click-to-show binding. We never preventDefault, so the click still
// reaches the page (links/buttons keep working); the tooltip reappears on the
// next mouse move.
function dismissTooltipOnClick(e) {
  if (
    setting["tooltipStickyBox"] === "true" &&
    tooltip?.popper?.contains?.(e.target)
  ) {
    return;
  }
  var key = mouseKeyMap[e.button];
  if (key !== "ClickLeft") {
    return;
  }
  if (
    key === setting["showTooltipWhen"] ||
    key === setting["TTSWhen"] ||
    key === setting["keySecondaryLang"]
  ) {
    return;
  }
  mouseMoved = false;
  stagedText = null; // drop a pending translation, and allow the same text again
  hideTooltip();
}
function handleMouseKeyUp(e) {
  releaseKeydownList(mouseKeyMap[e.button]);
}

function holdKeydownList(key, isRepeat = false) {
  // toggle mode (#321): the swap / secondary-lang key flips its state on each
  // fresh press and is NOT cleared on release, so it stays switched. Reading
  // sites (getMouseoverType, stageTooltipText) check keyDownList[key] as before,
  // so no other code path needs to change.
  if (isToggleKey(key)) {
    if (!keyPhysicalHeld[key]) {
      keyPhysicalHeld[key] = true; // ignore auto-repeat while physically held
      keyDownList[key] = !keyDownList[key];
      runKeydownPostProcess(key, true);
    }
    return;
  }
  var detectKeyDown = recordKeydownList(key);
  if (!isRepeat) {
    recordDoublePress(key);
  }
  runKeydownPostProcess(key, detectKeyDown);
}

function isToggleKey(key) {
  return (
    setting["swapKeyToggleMode"] === "true" &&
    key &&
    key !== "null" &&
    (key === setting["keyHoldMouseoverTextType"] ||
      key === setting["keySecondaryLang"])
  );
}

function recordKeydownList(key) {
  var detectKeyDown = false;
  if (key && !keyDownList[key] && !util.isCharKey(key)) {
    keyDownList[key] = true;
    detectKeyDown = true;
  }
  return detectKeyDown;
}

function recordDoublePress(key) {
  if (keyDownList[key]) {
    const now = Date.now();
    if (now - keyDownPressTime[key] < 1000) {
      keyDownDoublePress[key] = true;
    } else {
      keyDownDoublePress[key] = false;
    }
    keyDownPressTime[key] = Date.now();
  } else {
    keyDownList[key] = { lastPressed: Date.now() };
  }
}

async function runKeydownPostProcess(key, detectKeyDown) {
  // (#352) dispatch the newly-pressed key to every action bound to it, resolved
  // from the keyBindings reverse-lookup map (rebuilt on setting change). A key
  // may drive several actions; word-group saves arrive as {id} objects.
  if (detectKeyDown) {
    for (const action of keyBindings.get(key) || []) {
      if (typeof action === "object") {
        util.requestSaveTranslation(action.id); // per-group save shortcut
        continue;
      }
      dispatchAction(action);
    }
  }

  if (util.isCharKey(key)) {
    util.requestStopTTS(Date.now() + 500);
    killAutoReader();
  }
}

function dispatchAction(action) {
  switch (action) {
    case "keyDownTranslateWriting":
      translateWriting();
      break;
    case "keySpeechRecognition":
      speech.startSpeechRecognition();
      break;
    case "keyDownAutoReader":
      startAutoReader(true);
      break;
    case "keyDownTranslatePage":
      togglePageTranslate(setting);
      break;
    case "keyDownRegionOCR":
      // the capture covers the whole tab, so select on the top frame
      if (window === window.top) {
        startRegionOcr(setting);
      } else {
        util.sendMessage({ type: "startRegionOcr" });
      }
      break;
    case "keyToggleEnable": // master on/off for mouseover/select tooltip + TTS (#126)
      setExtensionDisabled(!extensionDisabled);
      util.sendMessage({
        type: "broadcastTab",
        data: { type: "toggleEnable", enabled: !extensionDisabled },
      });
      util.requestStopTTS(Date.now() + 500);
      break;
    case "keyTTSPause": // pause / resume TTS from where it left off (#124)
      util.requestPauseResumeTTS();
      break;
    case "keySecondaryLang":
      if (setting["translateTarget2"] != "null") {
        stageTooltipTextHover(null, false, true);
      } else {
        restartWordProcess();
      }
      break;
    default: // showTooltipWhen / TTSWhen / keyHoldMouseoverTextType: re-evaluate
      restartWordProcess();
      break;
  }
}

function setExtensionDisabled(isDisabled) {
  extensionDisabled = isDisabled;
  stagedText = null;
  hideTooltip();
}

// (#352) true when the key bound to actionName is currently held (keyDownList)
function isActionActive(actionName) {
  const key = setting[actionName];
  if (!key || key === "null") {
    return false;
  }
  return !!keyDownList[key];
}

async function startAutoReader(forceStart = false) {
  if (!forceStart && !keyDownList[setting["keyDownAutoReader"]]) {
    return;
  }
  var isTtsSwap = keyDownDoublePress[setting["keyDownAutoReader"]];
  var startId = ++autoReaderStartId;
  util.clearSelection();
  util.requestKillAutoReaderTabs();
  await killAutoReader();
  resetAutoReaderNav(); // fresh read -> fresh arrow-key history (#180)
  // hoveredData.mouseoverRange was detected with correct iframe-local coords;
  // re-detecting via clientX/clientY fails for scaled iframes (BookFusion)
  // because those are outer-page coords, not iframe-local coords.
  var mouseoverRange =
    hoveredData?.mouseoverRange ||
    (await getMouseoverText(clientX, clientY)).mouseoverRange;
  if (startId != autoReaderStartId) {
    return; // pressed again meanwhile
  }
  if (setting["showAutoReaderTranslation"] != "true") {
    hideTooltip();
  }
  autoReaderDone = processAutoReader(mouseoverRange, isTtsSwap);
}

function syncBookFusionActiveIframe(range) {
  if (!util.isBookFusion() || !range) return;
  for (const iframe of document.querySelectorAll('iframe[id^="bf-epub-view-"]')) {
    if (iframe.contentDocument?.contains(range.startContainer)) {
      bookFusionActiveIframe = iframe;
      return;
    }
  }
}

// arrow-key control while the read-aloud runs (#180):
//   left/right = previous/next paragraph, up/down = speed +/-
function handleAutoReaderKey(e) {
  if (
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.shiftKey ||
    dom_util.getFocusedWritingBox()
  ) {
    return false;
  }
  if (e.code == "ArrowLeft" || e.code == "ArrowRight") {
    autoReaderPending = e.code == "ArrowRight" ? "next" : "prev";
    // force-stop the current sentence (auto-reader TTS runs with noInterrupt) so
    // the loop's awaited callTTS resolves and advances to the chosen range.
    util.requestStopTTS(Date.now(), true);
    e.preventDefault();
    return true;
  }
  if (e.code == "ArrowUp" || e.code == "ArrowDown") {
    adjustAutoReaderSpeed(e.code == "ArrowUp" ? 0.1 : -0.1);
    e.preventDefault();
    return true;
  }
  return false;
}

// setting keys of the speed in effect for the languages being read
function getAutoReaderRateKeys() {
  var langs = autoReaderLangs.length
    ? autoReaderLangs
    : [setting["translateTarget"]];
  var keys = langs.map((lang) => {
    var code = String(lang);
    return (
      [code, normalizeLangCode(code), code.split("-")[0]]
        .map((name) => "ttsRate_" + name)
        .find((key) => setting[key] && setting[key] !== "default") || "voiceRate"
    );
  });
  return [...new Set(keys)];
}

// adjust the read-aloud speed (applies from the next paragraph). Changes whichever
// rate setting is actually in effect for the language being read, then persists it
// so the background TTS picks it up.
function adjustAutoReaderSpeed(delta) {
  var rate = getEffectiveAutoReaderRate();
  rate = Math.min(2.0, Math.max(0.5, Math.round((rate + delta) * 10) / 10));
  for (var key of getAutoReaderRateKeys()) {
    setting[key] = rate.toFixed(1);
  }
  setting.save?.();
  updateAutoReaderBar({ rate });
}

function getEffectiveAutoReaderRate() {
  return Number(setting[getAutoReaderRateKeys()[0]]) || 1.0;
}

function resetAutoReaderNav() {
  autoReaderHistory = [];
  autoReaderPos = -1;
  autoReaderPending = null;
}

function recordAutoReaderHistory(range) {
  // skip when re-entering a range we jumped to (already at this position)
  if (autoReaderHistory[autoReaderPos] === range) {
    return;
  }
  autoReaderHistory = autoReaderHistory.slice(0, autoReaderPos + 1);
  autoReaderHistory.push(range);
  autoReaderPos = autoReaderHistory.length - 1;
  if (autoReaderHistory.length > 300) {
    autoReaderHistory.shift();
    autoReaderPos -= 1;
  }
}

// decide the next range after a sentence finishes: honor a pending arrow jump
// (prev/next through history), otherwise advance forward normally.
function getAutoReaderNextRange(forwardRange) {
  var pending = autoReaderPending;
  autoReaderPending = null;
  if (pending === "prev" && autoReaderPos > 0) {
    autoReaderPos -= 1;
    return autoReaderHistory[autoReaderPos];
  }
  if (pending === "next" && autoReaderPos < autoReaderHistory.length - 1) {
    autoReaderPos += 1;
    return autoReaderHistory[autoReaderPos];
  }
  return forwardRange;
}

async function processAutoReader(stagedRange, isTtsSwap) {
  isAutoReaderRunning = true;
  var failCount = 0;
  try {
    while (stagedRange && !isStopAutoReaderOn) {
      var { nextRange, speechTime } = await readAutoReaderRange(
        stagedRange,
        isTtsSwap
      );
      // speech that ends at once has failed; don't race through the page
      var isFailed = speechTime < 150 && !autoReaderPending;
      failCount = isFailed ? failCount + 1 : 0;
      if (failCount >= 3) {
        break;
      }
      stagedRange = getAutoReaderNextRange(nextRange);
    }
  } catch (error) {
    console.log(error);
  }
  isStopAutoReaderOn = false;
  isAutoReaderRunning = false;
  autoReaderRange = null;
  hideTooltip();
  hideAutoReaderBar();
  resetAutoReaderNav(); // clear arrow-key history when reading stops (#180)
}

async function readAutoReaderRange(stagedRange, isTtsSwap) {
  syncBookFusionActiveIframe(stagedRange);
  autoReaderRange = stagedRange;
  recordAutoReaderHistory(stagedRange);
  showAutoReaderBar(
    {
      onPrev: () => {
        autoReaderPending = "prev";
        util.requestStopTTS(Date.now(), true);
      },
      onNext: () => {
        autoReaderPending = "next";
        util.requestStopTTS(Date.now(), true);
      },
      onPauseResume: () => {
        util.requestPauseResumeTTS();
      },
      onSpeedDelta: (delta) => {
        adjustAutoReaderSpeed(delta);
      },
      onStop: () => {
        killAutoReader();
      },
    },
    {
      rate: getEffectiveAutoReaderRate(),
      positionText: `#${autoReaderPos + 1}`,
      isPaused: false,
    }
  );
  var text = util.extractTextFromRange(stagedRange, autoReaderMaxLength);
  var isSourceTts = !readsTranslatedText(isTtsSwap);
  var needsTranslation = shouldTranslateAutoReader(isTtsSwap);
  var requestTranslation = () =>
    util.requestTranslate(
      text,
      setting["translateSource"],
      setting["translateTarget"],
      setting["translateReverseTarget"]
    );
  var translation = needsTranslation && text ? requestTranslation() : null;

  scrollAutoReader(stagedRange);
  setTimeout(() => {
    if (autoReaderRange === stagedRange) {
      highlightText(stagedRange, true);
    }
  }, autoReaderScrollTime);
  if (setting["showAutoReaderTranslation"] == "true") {
    showAutoReaderTooltip(stagedRange, translation);
  }

  var getNextRange = () =>
    getNextExpandedRange(stagedRange, setting["mouseoverTextType"]) ||
    getNextBookFusionChapterRange(stagedRange, setting["mouseoverTextType"]);
  var nextRange = getNextRange();
  preloadNextTranslation(nextRange, needsTranslation);
  if (!text) {
    return { nextRange };
  }

  var translatedData = isSourceTts ? null : await translation;
  var voiceTarget;
  if (!translatedData?.targetText || translatedData.isBroken) {
    // no usable translation: the original text can still be read (#391)
    var lang = await getReadingLang(text, translation);
    translatedData = { targetText: text, sourceLang: lang, targetLang: lang };
    voiceTarget = "source";
  }
  var { targetText, sourceLang, targetLang } = translatedData;
  autoReaderLangs = getSpokenLangs(sourceLang, targetLang, isTtsSwap);
  updateAutoReaderBar({ rate: getEffectiveAutoReaderRate() });
  if (isStopAutoReaderOn || autoReaderPending) {
    return { nextRange };
  }
  var startTime = Date.now();
  await callTTS(
    text,
    sourceLang,
    targetText,
    targetLang,
    startTime,
    true,
    isTtsSwap,
    voiceTarget
  );
  // the next text may have been added while reading (pdf pages render lazily)
  return {
    nextRange: nextRange || getNextRange(),
    speechTime: Date.now() - startTime,
  };
}

async function showAutoReaderTooltip(range, translation) {
  var { targetText, targetLang, isBroken } = (await translation) || {};
  if (autoReaderRange !== range) {
    return;
  }
  if (targetText && !isBroken) {
    showTooltip(wrapMain(targetText, targetLang), true);
  } else {
    hideTooltip(false, true);
  }
}

function getSpokenLangs(sourceLang, targetLang, isTtsSwap) {
  var voiceTarget = setting["voiceTarget"];
  if (/source.*target|target.*source/.test(voiceTarget)) {
    return [sourceLang, targetLang];
  }
  return [readsTranslatedText(isTtsSwap) ? targetLang : sourceLang];
}

function shouldTranslateAutoReader(isTtsSwap) {
  return (
    setting["showAutoReaderTranslation"] == "true" ||
    readsTranslatedText(isTtsSwap)
  );
}

function getNextBookFusionChapterRange(currentRange, detectType) {
  if (!util.isBookFusion() || !currentRange) return null;
  const iframes = Array.from(document.querySelectorAll('iframe[id^="bf-epub-view-"]'));
  const idx = iframes.findIndex((f) => f.contentDocument?.contains(currentRange.startContainer));
  if (idx < 0 || idx >= iframes.length - 1) return null;
  return getFirstExpandedRangeInDoc(iframes[idx + 1].contentDocument, detectType);
}

async function preloadNextTranslation(stagedRange, shouldTranslate) {
  if (!stagedRange || !shouldTranslate) {
    return;
  }
  await delay(700);
  if (!isAutoReaderRunning) {
    return;
  }
  var text = util.extractTextFromRange(stagedRange, autoReaderMaxLength);
  if (!text) {
    return;
  }
  util.requestTranslate(
    text,
    setting["translateSource"],
    setting["translateTarget"],
    setting["translateReverseTarget"]
  );
}

function scrollAutoReader(range) {
  var rect = range.getBoundingClientRect();
  if (util.isBookFusion()) {
    if (!bookFusionActiveIframe) return;
    var bfRect = bookFusionActiveIframe.getBoundingClientRect();
    var bfScaleY = bfRect.height / (bookFusionActiveIframe.offsetHeight || 1);
    var bfScrollTop = window.scrollY + bfRect.top + rect.top * bfScaleY - window.innerHeight / 2;
    $("body,html").animate({ scrollTop: bfScrollTop }, autoReaderScrollTime);
    return;
  }
  const scrollContainer = util.isPDFViewer()
    ? $("#viewerContainer")
    : $("body,html");
  const scrollTopValue = util.isPDFViewer()
    ? $("#viewerContainer").scrollTop() +
      rect.top -
      $("#viewerContainer").height() / 2
    : window.scrollY + rect.top - window.innerHeight / 2;

  scrollContainer.animate({ scrollTop: scrollTopValue }, autoReaderScrollTime);
}

async function killAutoReader() {
  if (!isAutoReaderRunning) {
    return;
  }
  if (!isStopAutoReaderOn) {
    isStopAutoReaderOn = true;
    util.requestStopTTS(Date.now(), true);
  }
  await autoReaderDone;
}

async function releaseKeydownList(key) {
  await delay(20);
  // toggle mode (#321): keep the toggled state on release, just allow the next
  // physical press to flip it again.
  if (isToggleKey(key)) {
    keyPhysicalHeld[key] = false;
    return;
  }
  keyDownList[key] = false;
  if (key == setting["keySpeechRecognition"]) {
    speech.stopSpeechRecognition();
  }
  if (key == setting["keySecondaryLang"] && setting["translateTarget2"] != "null") {
    stageTooltipTextHover(null, false, true);
  }
  if (key == setting["keyHoldMouseoverTextType"]) {
    restartWordProcess();
  }
}

function resetTooltipStatus(keyReset=true, mouseReset=true) {
  if (keyReset){
    keyDownList = { always: true }; //reset key press
    keyPhysicalHeld = {};
  }
  if (mouseReset) {
    mouseMoved = false;
    mouseMovedCount = 0;
  }
  selectedText = "";
  stagedText = null;
  hideTooltip();
  ocrView.removeAllOcrEnv();
  listenText = "";
  speech.stopSpeechRecognition();
}

async function restartWordProcess() {
  //rerun staged text
  await delay(10); //wait for select changed by click
  var outerSelectedText = getSelectionText();
  stagedText = null;
  if (outerSelectedText || selectedText) {
    stageTooltipTextSelect("", false);
  } else {
    forceTriggerMouseoverText();
    // stageTooltipTextHover("", false);
  }
}

function setMouseStatus(e) {
  clientX = e.clientX;
  clientY = e.clientY;
  mouseTarget = e.target;
}
function setTooltipPosition(x, y, moveSticky = false) {
  // top-right mode keeps the tooltip pinned at the corner, so don't track the mouse (#43)
  if (setting["tooltipPosition"] == "topright") {
    tooltipContainer?.css("transform", "none");
    return;
  }
  // Pinned tooltip mode: keep the balloon fixed in place while visible so the
  // user can move the mouse onto it and click Copy / Source / Speak buttons.
  if (
    !moveSticky &&
    setting["tooltipStickyBox"] === "true" &&
    tooltip?.state?.isVisible
  ) {
    return;
  }
  tooltipContainer?.css("transform", `translate(${x}px,${y}px)`);
}

function checkMouseOnceMoved(x, y) {
  if (
    mouseMoved == false &&
    Math.abs(x - clientX) + Math.abs(y - clientY) > 3 &&
    mouseMovedCount < 3
  ) {
    mouseMovedCount += 1;
  } else if (3 <= mouseMovedCount) {
    mouseMoved = true;
  }
  return mouseMoved;
}

function checkWindowFocus() {
  return mouseMoved && document.visibilityState == "visible";
}

function addMsgListener() {
  //handle copy
  util.addMessageListener("CopyRequest", (message) => {
    // every frame gets this; only a focused one may write the clipboard
    if (!util.isIframe() || document.hasFocus()) {
      TextUtil.copyTextToClipboard(message.text);
    }
  });
  util.addMessageListener("toggleEnable", (message) => {
    setExtensionDisabled(!message.enabled);
  });
  util.addMessageListener("killAutoReaderTabs", killAutoReader);
  util.addMessageListener("startRegionOcr", () => startRegionOcr(setting));
  // every frame gets this; only the one holding a selection answers
  browser.runtime.onMessage.addListener((message) => {
    var text = message.type == "getSelectionText" && getSelectionText();
    if (text) {
      return Promise.resolve({ text });
    }
  });
}

function getPageUrl() {
  return frameTabUrl ?? window.location.href;
}

function checkExcludeUrl() {
  var url = getPageUrl();
  var isExcludeBan = matchSite(url, setting["websiteExcludeList"]);
  var isWhiteListBan =
    setting["websiteWhiteList"]?.length != 0 &&
    !matchSite(url, setting["websiteWhiteList"]);

  // #297: choose whether the blacklist (exclude list), the whitelist, or both
  // govern. "auto" keeps the legacy behavior (both apply).
  var mode = setting["websiteFilterMode"];
  if (mode === "blacklist") {
    return isExcludeBan;
  }
  if (mode === "whitelist") {
    // #344: explicit Whitelist mode must take effect immediately — translate
    // only on whitelisted sites. An empty list therefore means "nowhere yet"
    // (block everywhere), unlike the auto/Both `isWhiteListBan` above whose
    // `length != 0` guard treats an empty whitelist as "no restriction".
    return !matchSite(url, setting["websiteWhiteList"]);
  }
  if (isExcludeBan || isWhiteListBan) {
    return true;
  }
}

// Match a URL against a user site list. In addition to match-url-wildcard's
// exact-host / explicit-wildcard rules, a bare domain entry ("example.com")
// also matches its subdomains ("www.example.com", "m.example.com"), which is
// what users expect when excluding/whitelisting a site (#197).
function matchSite(url, list) {
  if (!list || !list.length) {
    return false;
  }
  if (matchUrl(url, list)) {
    return true;
  }
  return list.some((entry) => {
    var host = String(entry)
      .replace(/^\w+:\/\//, "") // strip protocol
      .replace(/[\/?#].*$/, "") // strip path/query/hash
      .replace(/:\d+$/, ""); // strip port
    return host && matchUrl(url, "*." + host);
  });
}

// #262: per-site translate target. Users map sites to a language via
// websiteTargetLangList ("site=lang", e.g. "github.com=ko"); on a matching page
// we translate into that language instead of the global target. The override is
// applied as a runtime-only override (see setting.setLocalOverride) so it is
// never saved into the user's global target, and it flows to every consumer
// (tooltip, subtitle, page translate, TTS) that reads setting["translateTarget"].
var globalTranslateTarget = null;

function applyPerSiteTargetLang(changes) {
  // Track the user's real (global) target separately: on first run, and whenever
  // a live change to the global target lands (the storage listener has already
  // written it onto `setting` before this callback runs). On unrelated changes,
  // setting["translateTarget"] may currently hold our override, so don't re-read.
  if (globalTranslateTarget == null || changes?.translateTarget) {
    globalTranslateTarget = setting["translateTarget"];
  }
  var matched = matchTargetLangForUrl(
    getPageUrl(),
    setting["websiteTargetLangList"]
  );
  var effective = matched || globalTranslateTarget;
  if (setting.setLocalOverride) {
    setting.setLocalOverride("translateTarget", effective, globalTranslateTarget);
  } else {
    setting["translateTarget"] = effective;
  }
}

// Parse "site=lang" entries and return the target language whose site pattern
// matches the url (first match wins), or null. The site part uses the same
// matching rules as the exclude/whitelist lists (bare domain -> subdomains).
function matchTargetLangForUrl(url, list) {
  if (!list || !list.length) {
    return null;
  }
  for (var entry of list) {
    var raw = String(entry);
    var sep = raw.indexOf("=");
    if (sep <= 0) {
      continue;
    }
    var site = raw.slice(0, sep).trim();
    var lang = raw.slice(sep + 1).trim();
    if (site && lang && matchSite(url, [site])) {
      return lang;
    }
  }
  return null;
}

// setting handling & container style===============================================================

// settings that change neither the tooltip nor the text shown in it
const NON_TOOLTIP_SETTING =
  /^(popupCount|coffeeCount|lastSettingTab|langPriority|card[A-Z]|deck|history|wordGroups|saveContextMenu|compactMode|ui[A-Z]|voice|tts|neuralTts|useNeuralTts|sync|subtitleButtonToggle)/;
const SITE_LIST_SETTING = /^website/;
const SUBTITLE_SETTING =
  /^(detectSubtitle|subtitleButtonToggle|translateSource|translateTarget|translateReverseTarget|translatorVendor|langExcludeList|websiteTargetLangList)$/;

async function getSetting() {
  setting = await SettingUtil.loadSetting(handleSettingChange);
  applyPerSiteTargetLang(); // apply per-site translate-target override (#262)
  rebuildKeyBindings(); // rebuild the keyBindings map (#352)
  // history is left out of the setting callback, but a saved word is painted
  browser.storage.onChanged.addListener((changes) => {
    if (changes["historyList"] && isTooltipStarted && !isSiteExcluded) {
      refreshSavedWordHighlight(setting);
    }
  });
}

async function handleSettingChange(changes) {
  var isChanged = (pattern) =>
    Object.keys(changes).some((key) => pattern.test(key));

  if (isChanged(SITE_LIST_SETTING) && frameTabUrl != null) {
    frameTabUrl = await util.getTabUrl();
  }
  applyPerSiteTargetLang(changes); // re-derive per-site target override (#262)
  rebuildKeyBindings(); // rebuild the keyBindings map (#352)
  var wasExcluded = isSiteExcluded;
  if (isChanged(SITE_LIST_SETTING)) {
    await updateSiteExclusion();
  }
  if (!tooltip || isSiteExcluded) {
    return;
  }
  if (Object.keys(changes).some((key) => !NON_TOOLTIP_SETTING.test(key))) {
    resetTooltipStatus(true, false);
    applyStyleSetting();
    updateMouseoverDelay();
  }
  if (isChanged(SUBTITLE_SETTING)) {
    checkVideo();
  }
  speech.initSpeechRecognitionLang(setting);
  if (changes["wordGroups"] || wasExcluded) {
    refreshSavedWordHighlight(setting); // re-highlight on group enable/color change
  }
}

// Rebuild the key -> [action] reverse-lookup whenever a relevant setting changes
// (#352). OCR (keyDownOCR) is intentionally absent: it is polled on mousemove
// (ocrView.checkImage), not dispatched from a keydown.
function rebuildKeyBindings() {
  keyBindings.clear();
  comboBindings = [];

  const keyboardSettings = [
    "showTooltipWhen",
    "TTSWhen",
    "keySecondaryLang",
    "keyHoldMouseoverTextType",
    "keyDownTranslateWriting",
    "keySpeechRecognition",
    "keyDownAutoReader",
    "keyDownTranslatePage",
    "keyDownRegionOCR",
    "keyToggleEnable",
    "keyTTSPause",
  ];

  const addBinding = (key, action) => {
    if (!key || key === "null") {
      return;
    }
    if (isComboShortcut(key)) {
      comboBindings.push({ binding: key, action });
      return;
    }
    if (!keyBindings.has(key)) {
      keyBindings.set(key, []);
    }
    keyBindings.get(key).push(action);
  };

  for (const settingName of keyboardSettings) {
    addBinding(setting[settingName], settingName);
  }
  // per-group save shortcut, carried as an object so dispatch can tell it apart
  for (const group of setting["wordGroups"] || []) {
    addBinding(group.key, { type: "wordGroup", id: group.id });
  }
}

async function addElementEnv() {
  tooltipContainer = $("<div/>", {
    id: "mttContainer",
    class: "notranslate",
    // keep our injected node out of rich-text editors / page builders: it must
    // not be editable, and we tag it so editor serialization can ignore it (#102, #115)
    contenteditable: "false",
    "data-mtt": "1",
  });
  tooltipContainerEle = tooltipContainer.get(0);

  style = $("<style/>", {
    id: "mttstyle",
  }).appendTo("head");
  styleSubtitle = $("<style/>", {
    id: "mttstyleSubtitle",
  }).appendTo("head");

  tooltip = tippy(tooltipContainerEle, {
    content: "",
    trigger: "manual",
    allowHTML: true,
    theme: "custom",
    zIndex: 100000200,
    hideOnClick: false,
    role: "mtttooltip",
    interactive: true,
    plugins: [sticky],
  });

  // The tippy popper is appended to <html> (see applyStyleSetting's appendTo),
  // not inside #mttContainer, so mark it as non-translatable too; otherwise
  // Chrome's "translate this page" keeps re-translating our translated tooltip
  // and it flickers (#19).
  tooltip.popper?.classList.add("notranslate");
  tooltip.popper?.setAttribute("translate", "no");
  tooltip.popper?.addEventListener("mousedown", (e) => {
    if (e.target?.closest?.(".mtt-act-btn")) {
      e.stopPropagation();
    }
  });
  tooltip.popper?.addEventListener("click", (e) => {
    const btn = e.target?.closest?.(".mtt-act-btn");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const act = btn.getAttribute("data-mtt-action");
    if (act === "copy-target" && lastTooltipData?.targetText) {
      copyFromButton(btn, lastTooltipData.targetText);
    } else if (act === "copy-source" && lastTooltipData?.sourceText) {
      copyFromButton(btn, lastTooltipData.sourceText);
    } else if (act === "speak" && lastTooltipData) {
      handleTTS(
        lastTooltipData.sourceText,
        lastTooltipData.sourceLang,
        lastTooltipData.targetText,
        lastTooltipData.targetLang,
        Date.now(),
        false,
        false
      );
    } else if (act === "close") {
      stagedText = null;
      hideTooltip(true);
    }
  });
}

async function copyFromButton(btn, text) {
  if (btn.dataset.mttResult) {
    return;
  }
  btn.dataset.mttResult = "1";
  const prev = btn.textContent;
  btn.textContent = (await TextUtil.copyTextToClipboard(text)) ? "✓" : "✕";
  setTimeout(() => {
    btn.textContent = prev;
    delete btn.dataset.mttResult;
  }, 1000);
}

function applyStyleSetting() {
  var isSticky = setting["tooltipPosition"] == "follow" && setting["tooltipStickyBox"] !== "true";
  // pin the tooltip to the top-right corner instead of following the cursor, so
  // it stops popping up over the text while reading (#43)
  var isTopRight = setting["tooltipPosition"] == "topright";
  // tooltip opens above the cursor/text by default; "bottom" places it under the
  // text instead (user request). Any non-"bottom" value (incl. old stored
  // settings without the key) keeps the previous "top" behavior. Top Right stays
  // pinned to the corner and ignores this. (0.1.244)
  var placement = isTopRight
    ? "bottom-end"
    : setting["tooltipPlacement"] == "bottom"
    ? "bottom"
    : "top";
  tooltip.setProps({
    offset: [0, setting["tooltipDistance"]],
    sticky: isSticky ? "reference" : "popper",
    // Re-evaluate the live root on every show: SPA navigations may replace
    // <body>, and fullscreen only displays descendants of the fullscreen element.
    appendTo: isSticky ? tooltipContainerEle : () => getTooltipRoot(),
    placement: placement,
    animation: setting["tooltipAnimation"],
    // [show, hide] animation duration. Hide is configurable so users can make
    // the tooltip vanish instantly (0) or fade slower when the mouse leaves (#240).
    duration: [300, Number(setting["tooltipDisappearDuration"])],
  });
  // top-right mode anchors the (empty) container at the corner; other modes use
  // the 1000px-wide box centered on the cursor via setTooltipPosition's transform.
  var containerPosCss = isTopRight
    ? `top: 12px !important; right: 12px !important; left: auto !important; width: auto !important; margin: 0 !important;`
    : `left: 0 !important; top: 0 !important; width: 1000px !important; margin: 0px !important; margin-left: -500px !important;`;
  // user font prepended to the family stack (#86). Quote named fonts (may contain
  // spaces) but leave CSS generic families (sans-serif, ...) unquoted so they work.
  var customFont = setting["tooltipFontFamily"];
  var genericFonts = ["sans-serif", "serif", "monospace", "cursive", "fantasy", "system-ui"];
  var fontPrefix = customFont
    ? (genericFonts.includes(customFont) ? customFont : `"${customFont}"`) + ","
    : "";

  style.html(`
    #mttContainer {
      ${containerPosCss}
      position: fixed !important;
      z-index: 2147483647 !important; /* Maximum z-index to overcome overlays */
      background: none !important;
      pointer-events: none !important;
      display: inline-block !important;
      visibility: visible  !important;
      white-space: pre-line;
    }
    .tippy-box[data-theme~="custom"], .tippy-box[data-theme~="ocr"],
    .tippy-box[data-theme~="custom"] .tippy-content *,
    .tippy-box[data-theme~="ocr"] .tippy-content *,
    .tippy-box[data-theme~="transparent"] .tippy-content *{
      font-size: ${setting["tooltipFontSize"]}px  !important;
      text-align: ${setting["tooltipTextAlign"]} !important;
      overflow-wrap: break-word !important;
      color: ${setting["tooltipFontColor"]} !important;
      font-family: ${fontPrefix}
        -apple-system, BlinkMacSystemFont,
        "Segoe UI", "Roboto", "Oxygen",
        "Ubuntu", "Cantarell", "Fira Sans",
        "Droid Sans", "Helvetica Neue", sans-serif  !important;
      white-space: pre-line;
    }
    .tippy-box[data-theme~="custom"]{
      max-width: ${setting["tooltipWidth"]}px  !important;
      backdrop-filter: blur(${setting["tooltipBackgroundBlur"]}px) !important;
      background-color: ${setting["tooltipBackgroundColor"]} !important;
      border: 1px solid ${setting["tooltipBorderColor"]}; 
      box-shadow: rgba(50, 50, 93, 0.25) 0px 2px 5px -1px, rgba(0, 0, 0, 0.3) 0px 1px 3px -1px;
      opacity: 1.0; /* Adjusted opacity for transparency */
    }
    .tippy-box[data-theme~="ocr"]{
      backdrop-filter: blur(${setting["tooltipBackgroundBlur"]}px) !important;
      background-color: ${setting["tooltipBackgroundColor"]} !important;
      border: 1px solid ${setting["tooltipBorderColor"]}; 
      box-shadow: rgba(50, 50, 93, 0.25) 0px 2px 5px -1px, rgba(0, 0, 0, 0.3) 0px 1px 3px -1px;
      opacity: 1.0; /* Adjusted opacity for transparency */
    }
    .tippy-box[data-theme~="transparent"] {
      backdrop-filter: blur(${setting["tooltipBackgroundBlur"]}px) !important;
      background-color: ${setting["tooltipBackgroundColor"]} !important;
      border: 1px solid ${setting["tooltipBorderColor"]}; 
      box-shadow: rgba(50, 50, 93, 0.25) 0px 2px 5px -1px, rgba(0, 0, 0, 0.3) 0px 1px 3px -1px;
      opacity: 0.0; /* Adjusted opacity for transparency */
      transition: opacity 0.3s ease-in-out; /* Added transition for opacity */
    }
    /* Scope to our own tooltip roots only (theme custom/ocr/transparent).
       A bare [data-tippy-root] rule leaked onto sites that use Tippy.js for
       their own menus/popovers (e.g. zulip.com), forcing them to
       inline-block + always-visible and breaking every menu (#345). */
    [data-tippy-root]:has(> .tippy-box[data-theme~="custom"]),
    [data-tippy-root]:has(> .tippy-box[data-theme~="ocr"]),
    [data-tippy-root]:has(> .tippy-box[data-theme~="transparent"]) {
      display: inline-block !important;
      visibility: visible  !important;
    }
    .tippy-box[data-theme~='custom'][data-placement^='top'] > .tippy-arrow::before, .tippy-box[data-theme~='ocr'][data-placement^='top'] > .tippy-arrow::before { 
      border-top-color: ${setting["tooltipBackgroundColor"]} !important;
    }
    .tippy-box[data-theme~='custom'][data-placement^='bottom'] > .tippy-arrow::before, .tippy-box[data-theme~='ocr'][data-placement^='bottom'] > .tippy-arrow::before {
      border-bottom-color: ${setting["tooltipBackgroundColor"]} !important;
    }
    .tippy-box[data-theme~='custom'][data-placement^='left'] > .tippy-arrow::before, .tippy-box[data-theme~='ocr'][data-placement^='left'] > .tippy-arrow::before {
      border-left-color: ${setting["tooltipBackgroundColor"]} !important;
    }
    .tippy-box[data-theme~='custom'][data-placement^='right'] > .tippy-arrow::before, .tippy-box[data-theme~='ocr'][data-placement^='right'] > .tippy-arrow::before {
      border-right-color: ${setting["tooltipBackgroundColor"]} !important;
    }

    .mtt-highlight{
      background-color: ${setting["mouseoverTextHighlightColor"]}  !important;
      position: absolute !important;   
      z-index: 2147483646 !important; /* Slightly lower than tooltip */
      pointer-events: none !important;
      display: inline !important;
      border-radius: 3px !important;
    }
    .mtt-image{
      width: ${Number(setting["tooltipWidth"]) - 20}px  !important;
      border-radius: 3px !important;
    }
    .tippy-box[data-theme~="custom"] .mtt-tooltip-actions {
      display: flex !important;
      align-items: center !important;
      justify-content: flex-end !important;
      gap: 4px !important;
      margin-top: 6px !important;
      padding-top: 5px !important;
      border-top: 1px solid rgba(255, 255, 255, 0.18) !important;
      direction: ltr !important;
    }
    .tippy-box[data-theme~="custom"] .mtt-act-btn {
      background: rgba(255, 255, 255, 0.14) !important;
      color: inherit !important;
      border: none !important;
      border-radius: 4px !important;
      padding: 2px 6px !important;
      font-size: 11px !important;
      line-height: 1.3 !important;
      cursor: pointer !important;
      pointer-events: auto !important;
      transition: background 0.15s ease !important;
    }
    .tippy-box[data-theme~="custom"] .mtt-act-btn:hover {
      background: rgba(59, 130, 246, 0.55) !important;
    }
    .tippy-box[data-theme~="custom"] .mtt-act-close:hover {
      background: rgba(239, 68, 68, 0.65) !important;
    }
    .ocr_text_div{
      position: absolute;
      opacity: 0.4;
      color: transparent !important;
      border: 2px solid CornflowerBlue;
      background: none !important;
      border-radius: 3px !important;
    }`);
  styleSubtitle
    .html(
      `
    #ytp-caption-window-container .ytp-caption-segment {
      cursor: text !important;
      user-select: text !important;
      font-family: ${fontPrefix}
      -apple-system, BlinkMacSystemFont,
      "Segoe UI", "Roboto", "Oxygen",
      "Ubuntu", "Cantarell", "Fira Sans",
      "Droid Sans", "Helvetica Neue", sans-serif  !important;
    }
    .caption-visual-line{
      display: flex  !important;
      align-items: stretch  !important;
    }
    .caption-visual-line, .ytp-caption-segment {
      unicode-bidi: plaintext !important; /* each line follows its own language */
    }
    .captions-text .caption-visual-line:first-of-type:after {
      content: '⣿⣿';
      border-radius: 3px !important;
      color: white !important;
      background: transparent !important;
      box-shadow: rgba(50, 50, 93, 0.25) 0px 30px 60px -12px inset, rgba(0, 0, 0, 0.3) 0px 18px 36px -18px inset;
      display: inline-block;
      vertical-align: top;
      opacity:0;
      transition: opacity 0.7s ease-in-out;
    }
    .ytp-caption-segment{
      color: white !important;
      text-shadow: 1px 1px 2px black !important;
      ${setting["subtitleBackground"] === "false"
        ? "backdrop-filter: none !important; background: transparent !important;"
        : "backdrop-filter: blur(3px) !important; background: rgba(8, 8, 8, 0.1) !important;"}
    }
    .captions-text:hover .caption-visual-line:first-of-type:after {
      opacity:1;
    }
    .ytp-pause-overlay {
      display: none !important;
    }
    .ytp-expand-pause-overlay .caption-window {
      display: block !important;
    }
  `
    )
    .prop("disabled", setting["detectSubtitle"] == "null");
}

// url check and element env===============================================================

async function detectPDF() {
  if (
    setting["detectPDF"] == "true" &&
    util.isPDF() &&
    (await isPdfReadable()) &&
    !signal.aborted
  ) {
    openPdfIframe(window.location.href);
    // Register AFTER openPdfIframe: it rewrites the document (document.open),
    // which can drop listeners; adding it now keeps the wrapper window able to
    // catch the viewer iframe's error postMessage so the blob fallback can
    // re-mount for CORS/auth-gated PDFs.
    util.addFrameListener("pdfErrorLoadDocument", openPdfIframeBlob);
    return true;
  }
  return false;
}

// our viewer downloads the file again, which a one-time link or the result of a
// POST does not allow. Leave those to the browser's own viewer.
async function isPdfReadable() {
  if (!/^https?:/.test(window.location.href)) {
    return true;
  }
  var request = new AbortController();
  try {
    var res = await fetch(window.location.href, { signal: request.signal });
    if (!res.ok) {
      return false;
    }
    var reader = res.body.getReader();
    var head = "";
    while (head.length < 1024) {
      var { done, value } = await reader.read();
      if (done) {
        break;
      }
      head += String.fromCharCode(...value.subarray(0, 1024));
    }
    return head.slice(0, 1024).includes("%PDF-");
  } catch (error) {
    return false;
  } finally {
    request.abort();
  }
}

async function openPdfIframeBlob() {
  var url = window.location.href;
  var url = await util.getBlobUrl(url);
  openPdfIframe(url);
}

// Host our bundled PDF.js viewer while keeping the ORIGINAL pdf url in the
// address bar (that's the whole point of framing it instead of navigating the
// tab). We used to just append an <embed> to <body>, but recent Chrome renders
// a web PDF through an internal viewer "guest" surface that is NOT part of the
// page DOM (the body is left empty), so that <embed> was painted underneath and
// the hijack silently did nothing. Fully rewriting the document with
// document.open()/write() tears that native guest down; we then host the viewer
// in a full-page iframe. The top document stays the .pdf URL, so the address
// bar is unchanged, and the iframe (a child frame) can still postMessage the
// pdfErrorLoadDocument fallback up to us. viewer.html loads contentScript.js +
// pdfInject.js itself, so tooltips and PDF features work inside the frame.
function openPdfIframe(url) {
  var viewer = util.getPDFUrl(url);
  document.open();
  document.write(
    '<!doctype html><html><head><meta charset="utf-8">' +
      "<style>html,body{margin:0;padding:0;height:100%;background:#fff;overflow:hidden}" +
      "#mttPdfIframe{border:0;display:block;width:100vw;height:100vh}</style>" +
      '</head><body><iframe id="mttPdfIframe" allow="clipboard-write; clipboard-read"></iframe></body></html>'
  );
  document.close();
  // set src after write so the url doesn't need HTML-escaping into the markup
  document.getElementById("mttPdfIframe").src = viewer;
}

//check google docs=========================================================
function checkGoogleDocs() {
  if (!util.isGoogleDoc()) {
    return;
  }
  interceptGoogleDocKeyEvent();
}

async function interceptGoogleDocKeyEvent() {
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

function injectGoogleDocAnnotation() {
  if (!util.isGoogleDoc()) {
    return;
  }
  var s = document.createElement("script");
  s.src = browser.runtime.getURL("googleDocInject.js"); //chrome.runtime.getURL("js/docs-canvas.js");
  document.documentElement.appendChild(s);
}

//bookfusion=========================================================
function bindBookFusionIframe() {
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

// youtube================================
function checkVideo() {
  for (var key in subtitle) {
    subtitle[key].handleVideo(setting);
  }
}

//destruction ===================================
function loadDestructor() {
  // Unload previous content script if needed
  var evt = new CustomEvent(destructionEvent);
  evt.isMttRelay = true;
  window.dispatchEvent(evt); //call destructor to remove script
  window.addEventListener(destructionEvent, destructor, {
    capture: true,
    signal,
  }); //add destructor listener for later remove
}

function destructor(e) {
  // a page can send this too. Ours comes from this same script world, or, after
  // an extension update, finds this script cut off from the extension.
  if (!e.isMttRelay && util.isExtensionOnline()) {
    return;
  }
  resetTooltipStatus();
  if (isAutoReaderRunning) {
    isStopAutoReaderOn = true;
    hideAutoReaderBar();
  }
  cleanupPageTranslate();
  removePrevElement(); //remove element
  cleanupSavedWordHighlight(); //disconnect highlight observer + unwrap highlights
  controller.abort(); //clear all event Listener by controller signal
}

function addEventHandler(eventName, callbackFunc, capture = true) {
  //record event for later event signal kill
  return window.addEventListener(
    eventName,
    (e) => {
      if (!isSiteExcluded) {
        callbackFunc(e);
      }
    },
    {
      capture: capture,
      signal,
    }
  );
}

function removePrevElement() {
  $("#mttstyle").remove();
  $("#mttstyleSubtitle").remove();
  tooltip?.destroy();
  cancelRemoveTooltipContainer();
  tooltipContainer?.remove();
}

// speech recognition ====================================================

function loadSpeechRecognition() {
  speech.initSpeechRecognition(
    (speechText, isFinal) => {
      if (isFinal) {
        listenText = speechText;
        stageTooltipText(listenText, "listen");
      }
    },
    () => {
      listenText = "";
    }
  );
  speech.initSpeechRecognitionLang(setting);
}
