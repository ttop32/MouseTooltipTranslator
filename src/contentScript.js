// inject translation tooltip based on user text hover event
//it gets translation and tts from background.js
//intercept pdf url
import $ from "jquery";
import tippy, { sticky } from "tippy.js";
import matchUrl from "match-url-wildcard";
import delay from "delay";
import browser from "webextension-polyfill";
import TextUtil from "/src/util/text_util.js";
import * as i18n from "/src/util/i18n.js";
import { showNotice } from "/src/event/notice.js";
import SettingUtil from "/src/util/setting_util.js";
import { getRtlDir } from "/src/util/lang.js";

import {
  enableSelectionEndEvent,
  getSelectionText,
} from "/src/event/selection";
import {
  enableMouseoverTextEvent,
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
  initReadAloud,
  pauseResumeReading,
  isAutoReaderRunning,
  readsTranslatedText,
  getReadingLang,
  handleTTS,
  startAutoReader,
  handleAutoReaderKey,
  killAutoReader,
  abortAutoReader,
} from "/src/event/readAloud.js";
import {
  bookFusionActiveIframe,
  checkGoogleDocs,
  injectGoogleDocAnnotation,
  bindBookFusionIframe,
} from "/src/event/iframeRelay.js";
import { translateWriting } from "/src/event/translateWriting.js";
import {
  getTooltipStyle,
  getSubtitleStyle,
} from "/src/event/tooltipStyle.js";
import {
  togglePageTranslate,
  isPageTranslated,
  cleanupPageTranslate,
} from "/src/event/pageTranslate.js";

import * as ocrView from "/src/ocr/ocrView.js";
import {
  startRegionOcr,
  cancelRegionOcr,
  closeRegionOcrResult,
} from "/src/ocr/regionOcr.js";
import { isComboShortcut, matchShortcutEvent } from "/src/util/shortcut.js";
import subtitle from "/src/subtitle/subtitle.js";
import {
  langListOpposite,
  getLocalizedLangName,
  isRedundantTranslation,
  isLangExcluded,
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
var isTooltipStarted = false;
var isSiteExcluded = false; // the exclude / white list blocks this page
var frameTabUrl = null; // url of the tab, asked once by an iframe
var extensionDisabled = false; // session on/off toggled by keyToggleEnable (#126)

var tooltipRemoveTimeoutId = "";
var tooltipRemoveTime = 3000;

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
    bindBookFusionIframe(signal); // bridge bookfusion iframe events
    loadDestructor(); //remove previous tooltip script
    if (util.isIframe()) {
      frameTabUrl = await util.getTabUrl();
    }
    await getSetting(); //load setting
    initReadAloud(setting, {
      showTranslation: (targetText, targetLang) =>
        showTooltip([wrapMain(targetText, targetLang)], true),
      hideTooltip,
      highlightText,
      getHoveredRange,
    });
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
    checkGoogleDocs(signal); // check google doc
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

// hoveredData.mouseoverRange was detected with correct iframe-local coords;
// re-detecting via clientX/clientY fails for scaled iframes (BookFusion)
// because those are outer-page coords, not iframe-local coords.
async function getHoveredRange() {
  return (
    hoveredData?.mouseoverRange ||
    (await getMouseoverText(clientX, clientY)).mouseoverRange
  );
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
    hideTooltip(isAutoReaderRunning);
    return;
  } else if (!isTooltipOn && !isTtsOn) {
    hideTooltip(isAutoReaderRunning);
    return;
  } else if (!isTooltipOn) {
    hideTooltip(isAutoReaderRunning);
  }


  // skip translation for text matching the user's exclude regex (#36)
  if (isExcludedByRegex(text)) {
    stagedText = text;
    hideTooltip(isAutoReaderRunning);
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
    hideTooltip(isAutoReaderRunning);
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

function checkMouseTargetIsTooltip() {
  try {
    return $(tooltip?.popper)?.get(0)?.contains(mouseTarget);
  } catch (error) {
    return false;
  }
}

//tooltip show hide logic=========================================================
// takes elements, so text from outside can never be parsed as html
function showTooltip(elements, preserveAutoReaderHighlight = false) {
  var text = elements.map((element) => element.outerHTML).join("");
  var isNewText = prevTooltipText != text;
  if (isNewText) {
    hideTooltip(preserveAutoReaderHighlight);
  }
  prevTooltipText = text;
  cancelRemoveTooltipContainer();
  checkTooltipContainerInit();
  if (isNewText) {
    setTooltipPosition(clientX, clientY, true);
    var content = document.createDocumentFragment();
    content.append(...elements);
    tooltip?.setContent(content);
  }
  tooltip?.show();
}

function hideTooltip(preserveAutoReaderHighlight = false) {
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
  var dictData = isDictOn ? wrapDict(dict, targetLang) : null;

  var tooltipElements = [
    wrapMainImage(imageUrl) || dictData || wrapMain(targetText, targetLang),
    wrapInfoText(tooltipOriText, "i", sourceLang),
    wrapInfoText(tooltipTransliteration, "b"),
    wrapInfoText(tooltipLang, "sup"),
  ];
  lastTooltipData = {
    sourceText: text || "",
    targetText: targetText || "",
    sourceLang: sourceLang || setting["translateSource"],
    targetLang: targetLang || setting["translateTarget"],
  };
  if (setting["tooltipStickyBox"] === "true") {
    tooltipElements.push(
      $(
        '<div class="mtt-tooltip-actions" data-mtt="1" contenteditable="false">' +
          '<button type="button" class="mtt-act-btn" data-mtt-action="copy-target" title="Copy translated text">📋 Copy</button>' +
          '<button type="button" class="mtt-act-btn" data-mtt-action="copy-source" title="Copy original text">📄 Source</button>' +
          '<button type="button" class="mtt-act-btn" data-mtt-action="speak" title="Listen">🔊</button>' +
          '<button type="button" class="mtt-act-btn" data-mtt-action="save" title="Save">⭐</button>' +
          '<button type="button" class="mtt-act-btn mtt-act-close" data-mtt-action="close" title="Close">✕</button>' +
          "</div>"
      ).get(0)
    );
  }

  showTooltip(tooltipElements.filter(Boolean), isAutoReaderRunning);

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
    return null;
  }
  return $("<span/>", {
    dir: getRtlDir(targetLang),
    text: targetText,
  }).get(0);
}

function wrapDict(dict, targetLang) {
  if (!dict) {
    return null;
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
    .get(0);
}

function wrapInfoText(text, type, dirLang = null) {
  if (!text) {
    return null;
  }
  return $(`<${type}/>`, {
    dir: getRtlDir(dirLang),
    text: "\n" + text,
  }).get(0);
}

function wrapMainImage(imageUrl) {
  if (!imageUrl) {
    return null;
  }
  return $("<img/>", {
    src: imageUrl,
    class: "mtt-image",
  }).get(0);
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
    } else {
      ocrView.removeAllOcrEnv(); // as in 0.1.249, leaving an element clears the image translations
    }
  });
  addEventHandler("beforeunload", killAutoReader);

  // when the user focuses a rich-text editor, drop our injected container right
  // away so it can't be serialized into the edited HTML / saved by page builders
  // (#102, #115). Google Docs keeps the tooltip, so it is excluded.
  addEventHandler("focusin", () => {
    if (!util.isGoogleDoc() && dom_util.getFocusedWritingBox()) {
      hideTooltip();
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
      hideTooltip();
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
      translateWriting(setting);
      break;
    case "keySpeechRecognition":
      speech.startSpeechRecognition();
      break;
    case "keyDownAutoReader":
      startAutoReader(keyDownDoublePress[setting["keyDownAutoReader"]]);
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
      pauseResumeReading();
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
  util.addMessageListener("wordSaved", ({ text, isUpdated }) => {
    if (window !== window.top) return;
    const label = isUpdated
      ? i18n.getMessage("Already_saved") || "Already saved"
      : i18n.getMessage("Saved") || "Saved";
    showNotice(`${label}: ${TextUtil.truncate(text, 40)}`, 2000);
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
    // buttons of the popup, answered by the top frame only
    if (window === window.top) {
      if (message.type == "translatePage") {
        togglePageTranslate(setting);
      }
      if (/^(translatePage|getPageState)$/.test(message.type)) {
        return Promise.resolve({
          isEnabled: !extensionDisabled,
          isTranslated: isPageTranslated(),
        });
      }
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
    } else if (act === "save") {
      util.requestSaveTranslation();
    } else if (act === "close") {
      stagedText = null;
      hideTooltip();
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
  style.html(getTooltipStyle(setting));
  styleSubtitle
    .html(getSubtitleStyle(setting))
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
  abortAutoReader();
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
