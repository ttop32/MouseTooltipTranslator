// get mouse over text using range
// 1. get mouse xy
// 2. get range from overlapped xy element
// 3. expand range for char -> string
// 4. range to text

import * as util from "/src/util";
import { debounce } from "lodash";
import {
  getPdfLineSeparator,
  groupPdfParagraphs,
  isSamePdfLine,
} from "/src/util/pdf_text.js";

var clientX = 0;
var clientY = 0;
var _win;
var _isIframe = false;
var styleElement;
const PARENT_TAGS_TO_EXCLUDE = ["STYLE", "SCRIPT", "TITLE"];
var setting = {};
var getKeyDownList = {};
var mouseTarget = null;
let nodeLengthCache = new WeakMap(); // valid during one lookup, pages edit their text
var prevWordSegIndex = 0;

let triggerMouseoverTextWithDelay;
let hideIfNoTextWithDelay;

export function enableMouseoverTextEvent(
  _window = window,
  currentSetting,
  keyDownListGetter,
  signal
) {
  setting = currentSetting;
  getKeyDownList = keyDownListGetter;
  _win = _window;
  updateMouseoverDelay();

  window.addEventListener(
    "mousemove",
    (e) => {
      updateMouseoverXY(e);
      triggerMouseoverTextWithDelay();
      hideIfNoTextWithDelay?.();
    },
    { signal }
  );
  window.addEventListener("scroll", () => triggerMouseoverTextWithDelay(), {
    signal,
  });
  signal?.addEventListener("abort", cancelMouseoverDelay);
}

function cancelMouseoverDelay() {
  triggerMouseoverTextWithDelay?.cancel();
  hideIfNoTextWithDelay?.cancel();
}

export function updateMouseoverDelay() {
  cancelMouseoverDelay();
  const textDetectTime = Number(setting?.["mouseoverEventInterval"] || 300);
  triggerMouseoverTextWithDelay = debounce(async () => {
    triggerMouseoverText(await getMouseoverText(clientX, clientY));
  }, textDetectTime);

  // hiding must follow "Tooltip disappear duration", not the hover delay (#370):
  // once the pointer rests off any text, clear the tooltip after that shorter wait
  const hideDelay = Number(setting?.["tooltipDisappearDuration"]) || 0;
  hideIfNoTextWithDelay =
    hideDelay < textDetectTime
      ? debounce(async () => {
          var x = clientX;
          var y = clientY;
          var hovered = await getMouseoverText(x, y);
          // skip if the pointer moved while we were reading text (a newer run owns it)
          if (!hovered.mouseoverText && x == clientX && y == clientY) {
            triggerMouseoverText(hovered);
          }
        }, hideDelay)
      : null;
}

export async function forceTriggerMouseoverText() {
  triggerMouseoverText(await getMouseoverText(clientX, clientY));
}

function getMouseoverType() {
  var useSecondary =
    setting["keySecondaryLang"] != "null" &&
    getKeyDownList()[setting["keySecondaryLang"]] &&
    setting["translateTarget2"] != "null";

  //if secondary lang key pressed, use secondary detect type
  //if swap key pressed, swap detect type
  //if mouse target is special web block, handle as block
  var detectType = useSecondary
    ? setting["mouseoverTextType2"]
    : setting["mouseoverTextType"];
  detectType = getKeyDownList()[setting["keyHoldMouseoverTextType"]]
    ? detectType == "word"
      ? "sentence"
      : "word"
    : detectType;
  detectType = checkMouseTargetIsSpecialWebBlock() ? "container" : detectType;
  return detectType;
}

function checkMouseTargetIsSpecialWebBlock() {
  // if mouse targeted web element contain particular class name, return true
  //mousetooltip ocr block
  var classList = mouseTarget?.classList;
  return ["ocr_text_div", "textFitted"].some((className) =>
    classList?.contains(className)
  );
}

function updateMouseoverXY(e) {
  updateEbookWindowPos(e);
  updateWindowPos(e);
}

function updateEbookWindowPos(e) {
  if (e.ebookWindow) {
    _win = e.ebookWindow;
    _isIframe = true;
    clientX = e.iframeX;
    clientY = e.iframeY;
    mouseTarget = e.target;
  }
}
function updateWindowPos(e) {
  if (_isIframe) {
    return;
  }
  clientX = e.clientX;
  clientY = e.clientY;
  mouseTarget = e.target;
}

export function wrapMouseoverEvent(mouseoverText) {
  var evt = new CustomEvent("mouseoverText", {
    bubbles: true,
    cancelable: false,
  });
  evt.mouseoverText = mouseoverText;
  return evt;
}

export const triggerMouseoverText = (mouseoverText) => {
  var evt = wrapMouseoverEvent(mouseoverText);
  document.dispatchEvent(evt);
};

export async function getMouseoverText(x, y) {
  var mouseoverType = getMouseoverType();

  //get google doc select
  if (util.isGoogleDoc()) {
    return await getGoogleDocText(x, y, mouseoverType);
  }

  //get range
  var range = getPointedRange(x, y);

  //get text from range
  var mouseoverText = getTextFromRange(range, mouseoverType);
  // if fail detect using expand range use seg range
  if (
    !shouldUseSegmentation() &&
    (mouseoverType === "word" || mouseoverType === "sentence") &&
    !mouseoverText["mouseoverText"] &&
    checkContainerDetectText(range) // check if container detect text
  ) {
    return getTextFromRange(range, mouseoverType, true);
  }

  return mouseoverText;
}

function getTextFromRange(range, mouseoverType, useSegmentation= false) {
  var output = { mouseoverText: "", mouseoverRange: range };
  var wordRange = expandRange(range, mouseoverType, useSegmentation);
  if (checkXYInElement(wordRange, clientX, clientY)) {
    output["mouseoverText"] = util.extractTextFromRange(wordRange);
    output["mouseoverRange"] = wordRange;
  }
  // console.log(output["mouseoverText"])
  return output;
}

function shouldUseSegmentation() {
  return isFirefox() || util.isPDFViewer();
}

function expandRange(range, type, useSegmentation) {
  try {
    // bail if the range's node was detached from the DOM (dynamic pages /
    // other extensions removing nodes). expand()/setEndAfter() throw on a
    // null or parentless node, which only spammed the console (#104).
    if (!range || !range.startContainer || !range.startContainer.isConnected) {
      return;
    }
    if (util.isPDFViewer()) {
      const pdfRange = expandPdfRange(range, type);
      if (pdfRange) {
        return pdfRange;
      }
    }
    if (type == "container") {
      // get whole text paragraph
      range = getContainerRange(range);
    } else if (shouldUseSegmentation() || useSegmentation) {
      // for firefox, use segmentation to extract word
      range = expandRangeWithSeg(range, type);
    } else {
      // for chrome, use range expand
      range = getExpandRange(range, type);
    }
    return range;
  } catch (error) {
    console.log(error);
  }
}

function expandPdfRange(range, type) {
  const node = range.startContainer;
  const textLayer = node.parentElement?.closest(".textLayer");
  if (!textLayer || node.nodeType !== Node.TEXT_NODE) {
    return null;
  }

  const items = [];
  const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
  let textNode;
  while ((textNode = walker.nextNode())) {
    if (!textNode.data.trim() && textNode !== node) {
      continue;
    }
    const { left, right, top, bottom } =
      textNode.parentElement.getBoundingClientRect();
    items.push({ node: textNode, left, right, top, bottom });
  }
  const paragraph = groupPdfParagraphs(items).find((list) =>
    list.some((item) => item.node === node)
  );

  // same length as the text nodes plus separators, to map an index back to a node
  let text = "";
  let prev = null;
  for (const item of paragraph) {
    const data = item.node.data.replace(/\s/g, " ");
    if (prev && !isSamePdfLine(prev, item)) {
      text += getPdfLineSeparator(text, data);
    }
    item.start = text.length;
    text += data;
    prev = item;
  }

  // longer text is not translated at all, so fall back to the sentence
  if (type === "container" && text.length > 1000) {
    type = "sentence";
  }
  let start = 0;
  let end = text.length;
  if (type !== "container") {
    const index =
      paragraph.find((item) => item.node === node).start +
      getPointedOffset(range);
    const segment = getWordSegmentInfo(text, type).find(
      (meta) => meta.index <= index && index < meta.index + meta.segment.length
    );
    if (segment) {
      start = segment.index;
      end = segment.index + segment.segment.length;
    }
  }

  const first = paragraph.findLast((item) => item.start <= start);
  const last = paragraph.findLast((item) => item.start < end);
  const output = document.createRange();
  output.setStart(first.node, Math.min(start - first.start, first.node.length));
  output.setEnd(last.node, Math.min(end - last.start, last.node.length));
  return output;
}

// a caret on the right half of a character sits after it
function getPointedOffset(range) {
  const { startContainer: node, startOffset } = range;
  if (startOffset > 0) {
    const charRange = document.createRange();
    charRange.setStart(node, startOffset - 1);
    charRange.setEnd(node, startOffset);
    if (startOffset >= node.length || isPointInRange(charRange, clientX, clientY)) {
      return startOffset - 1;
    }
  }
  return startOffset;
}

function getContainerRange(rangeOri) {
  var range = rangeOri.cloneRange();
  // climb past inline wrappers to the nearest block-level ancestor so sites that
  // wrap each line/segment of a paragraph in its own inline <span> (e.g. X.com)
  // select the whole block as the container instead of a single inline fragment
  // (which only matched one "sentence"). (#254)
  var block = getBlockAncestor(range.startContainer);
  if (block) {
    range.selectNodeContents(block);
    return range;
  }
  // fallback: original single-parent behavior
  range.setStartBefore(range.startContainer);
  range.setEndAfter(range.startContainer);
  range.setStart(range.startContainer, 0);
  return range;
}

function getBlockAncestor(node) {
  var el = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  if (!el) {
    return null;
  }
  // walk up while the current element is inline, but never past a block parent
  // and never up to body/html (which would grab the entire page).
  while (
    el.parentElement &&
    el.parentElement !== document.body &&
    el.parentElement !== document.documentElement &&
    isInlineElement(el)
  ) {
    el = el.parentElement;
  }
  return el;
}

function isInlineElement(el) {
  try {
    var display = getComputedStyle(el).display;
    return (
      display.startsWith("inline") || display === "ruby" || display === "contents"
    );
  } catch (error) {
    return false;
  }
}

function getExpandRange(rangeOri, type) {
  var range = rangeOri.cloneRange();
  range.expand(type); // "word" or "sentence"
  return range;
}

//browser get pointed range ===================================================

function getPointedRange(x, y) {
  return (
    caretRangeFromPoint(x, y, _win.document) ||
    caretRangeFromPointOnPointedElement(x, y) ||
    caretRangeFromPointOnShadowDom(x, y)
  );
}

export function caretRangeFromPoint(x, y, _document = document) {
  var range;
  if (!_document?.caretRangeFromPoint) {
    var caretPos = _document.caretPositionFromPoint(x, y);
    if (!caretPos?.offsetNode) {
      return;
    }
    range = document.createRange();
    range.setStart(caretPos.offsetNode, caretPos.offset);
    range.setEnd(caretPos.offsetNode, caretPos.offset);
  } else {
    range = _document?.caretRangeFromPoint(x, y);
  }

  //if no range or is not text, give null
  if (range?.startContainer?.nodeType !== Node.TEXT_NODE) {
    return;
  }
  return range;
}

export function caretRangeFromPointOnDocument(x, y) {
  var textNodes = textNodesUnder(document.body);
  return getRangeFromTextNodes(x, y, textNodes);
}

export function caretRangeFromPointOnPointedElement(x, y) {
  var pointedElements = document.elementsFromPoint(x, y);

  pointedElements = pointedElements.filter(
    (ele) => ele.offsetHeight < 1000 && ele.offsetWidth < 1000
  );
  if (pointedElements.length == 0) {
    return;
  }
  var textNodes = textNodesUnder(pointedElements[pointedElements.length - 1]);

  return getRangeFromTextNodes(x, y, textNodes);
}

export function caretRangeFromPointOnShadowDom(x, y) {
  // get all text from shadows
  var shadows = util.getAllShadows();

  //filter shadow dom by parent position overlap
  //get all text node
  var textNodes = shadows
    .filter((shadow) => checkXYInElement(shadow?.host, x, y))
    .map((shadow) => Array.from(textNodesUnder(shadow)))
    .flat();

  return getRangeFromTextNodes(x, y, textNodes);
}

function getRangeFromTextNodes(x, y, textNodes) {
  //filter no text
  // filter no pos overlap
  // convert text node to char range
  var ranges = textNodes
    .filter((textNode) => textNode.data.trim())
    .filter((textNode) => checkXYInElement(getTextRange(textNode), x, y))
    .map((textNode) => Array.from(getCharRanges(textNode)))
    .flat();
  // get char range in x y
  var ranges = ranges.filter((range) => checkXYInElement(range, x, y));
  if (ranges.length) {
    return ranges[0];
  }
}

export function getAllTextNodes(el) {
  // https://stackoverflow.com/questions/10730309/find-all-text-nodes-in-html-page
  var n,
    a = [],
    walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
  while ((n = walk.nextNode())) a.push(n);
  return a;
}

function textNodesUnder(el) {
  return walkNodeTree(el, NodeFilter.SHOW_TEXT, {
    inspect: (textNode) =>
      !PARENT_TAGS_TO_EXCLUDE.includes(textNode?.parentElement?.nodeName),
  });
}

function walkNodeTree(
  root,
  whatToShow = NodeFilter.SHOW_ALL,
  { inspect, collect, callback } = {}
) {
  const walker = document.createTreeWalker(root, whatToShow, {
    acceptNode(node) {
      if (inspect && !inspect(node)) {
        return NodeFilter.FILTER_REJECT;
      }
      if (collect && !collect(node)) {
        return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes = [];
  let n;
  while ((n = walker.nextNode())) {
    callback?.(n);
    nodes.push(n);
  }

  return nodes;
}

export function getTextRange(textNode) {
  var range = document.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, textNode.length);
  return range;
}

export function getCharRanges(textNode) {
  var ranges = [];
  for (let i = 0; i < textNode.length; i++) {
    var range = document.createRange();
    range.setStart(textNode, i);
    range.setEnd(textNode, i + 1);
    ranges.push(range);
  }
  return ranges;
}

export function checkXYInElement(ele, x, y) {
  try {
    if (!ele) {
      return false;
    }
    var rect = ele.getBoundingClientRect(); //mouse in word rect
    if (rect.left > x || rect.right < x || rect.top > y || rect.bottom < y) {
      return false;
    }
    return true;
  } catch (error) {
    return false;
  }
}

function checkContainerDetectText(rangeOri) {
  var mouseoverText = getTextFromRange(rangeOri, "container");
  return mouseoverText["mouseoverText"] ? mouseoverText : null;
}

//firefox word break ====================================
function expandRangeWithSeg(rangeOri, type = "word") {
  //check text exist over container for fast checking
  var range = rangeOri.cloneRange();
  const { x, y } = getRangeCenterXY(range);
  var rangeContainer = expandRange(range, "container");

  const textNode = rangeContainer.commonAncestorContainer;
  // var wholeText = textNode.innerText;
  // console.timeEnd("expandRangeWithSeginit");
  // console.log("Expanded Range with Segmentation:", wholeText);
  // console.time("getWordSegmentInfo");

  // console.timeEnd("getWordSegmentInfo");
  // console.log("Word Segment Info:", wordSliceInfo);

  // console.log('==========================================================');
  // var wholeText = textNode.innerText;
  // var wordSliceInfo = getWordSegmentInfo(wholeText, type);

  // console.log("wholeText:", wholeText);
  // var textLength = wholeText.length;
  // var newLineCount = (wholeText.match(/\n/g) || []).length;

  // console.log("Text Length:", textLength);
  // console.log("New Line Count:", newLineCount);

  // console.log("wordSliceInfo:", wordSliceInfo);

  // console.log('==========================================================2');
  var wholeText = getNodeText(textNode);

  var wordSliceInfo = getWordSegmentInfo(wholeText, type);
  // console.log("wholeText:", wholeText);
  // var textLength = wholeText.length;
  // var newLineCount = (wholeText.match(/\n/g) || []).length;

  var char = getCurrentMousePointedChar(rangeOri, x, y);
  var wordSegInfoFiltered = filterWordSegInfo(wordSliceInfo, char);
  // get all word range by segment
  // console.time("findWordRange");
  const currentWordNode = findWordRange(
    wordSegInfoFiltered,
    textNode,
    x,
    y,
    char
  );
  // console.timeEnd("findWordRange");
  return currentWordNode;
}
function getCurrentMousePointedChar(range, x, y) {
  if (!range || range.startContainer.nodeType !== Node.TEXT_NODE) return null;

  const textContent = range.startContainer.textContent;
  if (!textContent) return null;

  const clonedRange = range.cloneRange();
  for (let i = 0; i < textContent.length; i++) {
    clonedRange.setStart(range.startContainer, i);
    clonedRange.setEnd(range.startContainer, i + 1);

    if (isPointInRange(clonedRange, x, y)) {
      return textContent[i];
    }
  }

  return null;
}

function isPointInRange(range, x, y) {
  const rects = range.getClientRects();
  for (const rect of rects) {
    if (
      x >= rect.left &&
      x <= rect.right &&
      y >= rect.top &&
      y <= rect.bottom
    ) {
      return true;
    }
  }
  return false;
}

function getRangeCenterXY(range) {
  if (!range || !range.getClientRects) {
    return {x: 0, y: 0};
  }
  const rects = range.getClientRects();
  if (rects.length === 0) return {x: 0, y: 0};
  const rect = rects[0];
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  return { x: centerX, y: centerY };
}

function getWordSegmentInfo(text, type) {
  const segmenter = new Intl.Segmenter("en-US", { granularity: type });
  const wordsMeta = [...segmenter.segment(text)];
  return wordsMeta;
}

function filterWordSegInfo(wordSegInfo, char) {
  if (!char) {
    return [];
  }
  var newLineCount = 0;
  var wordSegInfoExtract = wordSegInfo
    .map((wordMeta, itemIndex) => {
      var word = wordMeta.segment;
      var index = wordMeta.index;
      var newLine = 0;
      // if (word.includes("\n")) {
      //   var newLine = (word.match(/\n/g) || []).length; // count new line
      //   word = word.replace(/\n/g, "");
      //   newLineCount += newLine;
      //   index -= newLineCount; // Adjust index only once
      // } else {
      //   var newLine = 0;
      //   index -= newLineCount; // Adjust index only once
      // }
      return {
        segment: word,
        index: index, // Use the updated index
        newLine: newLine,
        itemIndex: itemIndex, // Add item index key
      };
    })
    .filter((wordMeta) => wordMeta.segment.length > 0)
    .filter((wordMeta) => wordMeta.segment.includes(char)); // filter out current mouse pointed char

  return wordSegInfoExtract;
}

function findWordRange(wordSegInfo, textNode, x, y) {
  nodeLengthCache = new WeakMap();
  // Sort wordSegInfo by previous word segment index
  wordSegInfo.sort((a, b) => {
    const distanceA = Math.abs(a.itemIndex - prevWordSegIndex);
    const distanceB = Math.abs(b.itemIndex - prevWordSegIndex);
    return distanceA - distanceB;
  });

  for (const wordMeta of wordSegInfo) {
    try {
      var index = wordMeta.index + wordMeta.newLine;
      var word = wordMeta.segment;
      var wordLen = word.length;
      var wordRange = document.createRange();
      const selectedNode1 = selectNode(textNode, index);
      const selectedNode2 = selectNode(textNode, index + wordLen);
      wordRange.setStart(selectedNode1.node, selectedNode1.index);
      wordRange.setEnd(selectedNode2.node, selectedNode2.index);

      if (isPointInRange(wordRange, x, y)) {
        prevWordSegIndex = wordMeta.itemIndex;
        return wordRange;
      }
    } catch (error) {
      console.log(error);
    }
  }
  return null;
}

function selectNode(node, offset) {
  if (node.nodeType === Node.TEXT_NODE) {
    return { node, index: offset };
  }

  let prevLen = 0;
  for (const child of node.childNodes) {
    const len = getNodeLength(child);

    if (prevLen <= offset && offset <= prevLen + len) {
      return selectNode(child, offset - prevLen);
    }
    prevLen += len;
  }
  return { node, index: offset };
}

function getNodeLength(ele) {
  if (nodeLengthCache.has(ele)) {
    return nodeLengthCache.get(ele);
  }

  let length;
  if (ele.nodeType === Node.TEXT_NODE) {
    length = ele?.textContent?.length || 0;
  } else {
    length = Array.from(ele.childNodes).reduce(
      (len, child) => len + getNodeLength(child),
      0
    );
  }

  nodeLengthCache.set(ele, length);
  return length;
}

function getNodeText(ele) {
  if (ele.nodeType === Node.TEXT_NODE) {
    return ele.textContent || "";
  }
  return Array.from(ele.childNodes).reduce(
    (text, child) => text + getNodeText(child),
    ""
  );
}

function getCenterXY(ele) {
  const { left, top, width, height } = ele.getBoundingClientRect();
  const centerX = left + width / 2;
  const centerY = top + height / 2;
  return { x: centerX, y: centerY };
}

// get first range in a document (used for next chapter continuation) ===========
export function getFirstExpandedRangeInDoc(doc, detectType) {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const textNode = walker.nextNode();
  if (!textNode) return null;
  const range = doc.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, 0);
  return expandRange(range, detectType) ?? null;
}

// get next range ===========================
export function getNextExpandedRange(range, detectType) {
  let nextRange = range;
  let offsetIncrement = 1;

  while (nextRange && checkSameRange(nextRange, range)) {
    nextRange = getNextRange(nextRange, offsetIncrement);
    nextRange = expandRange(nextRange, detectType);
    offsetIncrement += 1;
  }

  // expand("sentence") can snap back to the same start as the current range:
  // it expanded backward into already-read content (e.g. across a text-less
  // YouTube thumbnail/menu block, or an inline element at a paragraph end).
  if (nextRange && rangeHasSameStart(nextRange, range)) {
    // first try the unread tail of this same sentence
    try {
      const clipped = nextRange.cloneRange();
      clipped.setStart(range.endContainer, range.endOffset);
      if (clipped.toString().trim()) return clipped;
    } catch {}
    nextRange = null; // nothing new here
  }

  if (nextRange && !isPdfViewerUi(nextRange)) return nextRange;

  // normal advance found nothing new (a text-less gap or the end of a block).
  // Walk forward to the next unread text and expand from there, so the reader
  // keeps moving down a grid / list (e.g. a YouTube results list) instead of
  // stopping at the first gap. Forward-only + ends at the last text node, so
  // it can't loop.
  return getForwardExpandedRange(range, detectType);
}

// the text after the last page belongs to the viewer itself
function isPdfViewerUi(range) {
  return (
    util.isPDFViewer() &&
    !document.getElementById("viewer")?.contains(range.endContainer)
  );
}

const MAX_FORWARD_SKIPS = 10; // un-expandable spots to step over before giving up

function getForwardExpandedRange(range, detectType) {
  const doc = range.endContainer.ownerDocument || document;
  if (!doc.body) return null;

  const root = (util.isPDFViewer() && doc.getElementById("viewer")) || doc.body;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.textContent && n.textContent.trim()
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
  });
  // resume scanning right after the text we last read
  walker.currentNode =
    range.endContainer.nodeType === Node.TEXT_NODE
      ? range.endContainer
      : range.endContainer.childNodes[range.endOffset] || range.endContainer;

  let skips = 0;
  let textNode;
  while ((textNode = walker.nextNode()) && skips < MAX_FORWARD_SKIPS) {
    const seed = doc.createRange();
    seed.setStart(textNode, 0);
    seed.setEnd(textNode, 0);

    const expanded = expandRange(seed, detectType);
    if (!expanded || !expanded.toString().trim()) {
      skips += 1;
      continue;
    }
    // if it expanded backward into already-read content, clip to where we stopped
    try {
      if (expanded.compareBoundaryPoints(Range.END_TO_START, range) < 0) {
        expanded.setStart(range.endContainer, range.endOffset);
        if (!expanded.toString().trim()) {
          skips += 1;
          continue;
        }
      }
    } catch {}
    return expanded;
  }
  return null;
}

function rangeHasSameStart(nextRange, range) {
  return (
    nextRange.startContainer === range.startContainer &&
    nextRange.startOffset === range.startOffset
  );
}

function checkSameRange(range1, range2) {
  return (
    range1.startContainer === range2.startContainer &&
    range1.startOffset === range2.startOffset &&
    range1.endContainer === range2.endContainer &&
    range1.endOffset === range2.endOffset
  );
}
function getFirstTextInNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    // skip empty / whitespace-only nodes so the reader doesn't land on a blank gap
    return node.textContent?.trim() ? { node, index: 0 } : null;
  }
  for (const child of node.childNodes) {
    const result = getFirstTextInNode(child);
    if (result) return result;
  }
  return null;
}

function getNextRange(range, offsetIncrement = 1) {
  nodeLengthCache = new WeakMap();
  const endContainer = range.endContainer;
  const endOffset = range.endOffset;
  const rangeClone = range.cloneRange();
  let nextNodeAndOffset;

  if (endContainer.nodeType !== Node.TEXT_NODE) {
    // endOffset is a child-node index; find the first text node starting from that child
    for (let i = endOffset; i < endContainer.childNodes.length; i++) {
      nextNodeAndOffset = getFirstTextInNode(endContainer.childNodes[i]);
      if (nextNodeAndOffset) break;
    }
    if (!nextNodeAndOffset) {
      // no text in remaining children — advance past this element
      nextNodeAndOffset = getNextNodeAndOffset(
        getNextSiblingElement(endContainer),
        0
      );
    }
  } else {
    nextNodeAndOffset = getNextNodeAndOffset(endContainer, endOffset + offsetIncrement);
  }

  if (!nextNodeAndOffset) return null;
  const { node, index } = nextNodeAndOffset;
  rangeClone.setStart(node, index);
  rangeClone.setEnd(node, index);
  return rangeClone;
}

function getNextNodeAndOffset(element, offset) {
  if (!element) {
    return;
  }
  const { node, index } = selectNode(element, offset);
  if (!node.length || index >= node.length) {
    const nextElement = getNextSiblingElement(element);
    return getNextNodeAndOffset(nextElement, 0);
  }

  return { node, index };
}

function getNextSiblingElement(element) {
  if (!element || element === document.body || element instanceof ShadowRoot) {
    return null;
  }
  return element.nextElementSibling || getNextSiblingElement(element.parentElement);
}

function isFirefox() {
  return !document.createRange().expand;
  // return true;
}

//google doc hover =========================================================
// https://github.com/Amaimersion/google-docs-utils/issues/10

async function getGoogleDocText(x, y, mouseoverType) {
  var textElement;
  var rect = getGoogleDocRect(x, y);
  var { textElement, range } = getGoogleDocCaretRange(rect, x, y);
  var mouseoverText = await getTextFromRange(range, mouseoverType);
  textElement?.remove();
  return mouseoverText;
}

function getGoogleDocRect(x, y) {
  if (!styleElement) {
    styleElement = document.createElement("style");
    styleElement.id = "enable-pointer-events-on-rect";
    styleElement.textContent = [
      `.kix-canvas-tile-content{pointer-events:none!important;}`,
      `#kix-current-user-cursor-caret{pointer-events:none!important;}`,
      `.kix-canvas-tile-content svg>g>rect{pointer-events:all!important; stroke-width:7px !important;}`,
    ].join("\n");

    const parent = document.head || document.documentElement;
    if (parent !== null) {
      parent.appendChild(styleElement);
    }
  }

  styleElement.disabled = false;
  const rect = document.elementFromPoint(x, y);
  styleElement.disabled = true;

  return rect;
}

function getGoogleDocCaretRange(rect, x, y) {
  const text = rect?.getAttribute("aria-label");
  if (!text || rect.tagName !== "rect") return {};

  const textNode = document.createTextNode(text);
  const textElement = createTextOverlay(rect, textNode);

  let range = document.createRange();
  let start = 0;
  let end = textNode.nodeValue.length;
  while (end - start > 1) {
    const mid = Math.floor((start + end) / 2);
    range.setStart(textNode, mid);
    range.setEnd(textNode, end);
    const rects = range.getClientRects();
    if (isPointInAnyRect(x, y, rects)) {
      start = mid;
    } else {
      if (x > rects[0]?.right) {
        start = end;
      } else {
        end = mid;
      }
    }
  }

  return { textElement, range };
}

function createTextOverlay(rect, textNode) {
  const textElement = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "text"
  );
  const transform = rect.getAttribute("transform") || "";
  const font = rect.getAttribute("data-font-css") || "";

  textElement.setAttribute("x", rect.getAttribute("x"));
  textElement.setAttribute("y", rect.getAttribute("y"));
  textElement.appendChild(textNode);
  textElement.style.setProperty("all", "initial", "important");
  textElement.style.setProperty("transform", transform, "important");
  textElement.style.setProperty("font", font, "important");
  textElement.style.setProperty("text-anchor", "start", "important");

  rect.parentNode.appendChild(textElement);

  const elementRect = rect.getBoundingClientRect();
  const textRect = textElement.getBoundingClientRect();
  const yOffset =
    (elementRect.top - textRect.top + (elementRect.bottom - textRect.bottom)) *
    0.5;
  textElement.style.setProperty(
    "transform",
    `translate(0px,${yOffset}px) ${transform}`,
    "important"
  );

  return textElement;
}

function isPointInAnyRect(x, y, rects) {
  for (const rect of rects) {
    if (
      x >= Math.floor(rect.left) &&
      x <= Math.floor(rect.right) &&
      y >= Math.floor(rect.top) &&
      y <= Math.floor(rect.bottom)
    ) {
      return true;
    }
  }
  return false;
}
