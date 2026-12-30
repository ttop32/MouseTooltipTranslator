// Full-page translation (#177) with Bilingual / Immersive paragraph mode
// and legacy in-place replace mode.
//
// Toggle: translate page paragraphs (bilingual mode) or visible text nodes
// (replace mode); toggle again to cleanly restore the original page.
import * as util from "/src/util";
import { getRtlDir } from "/src/util/lang.js";

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEXTAREA",
  "INPUT",
  "SELECT",
  "CODE",
  "PRE",
  "SVG",
  "CANVAS",
]);

const BLOCK_SELECTOR =
  "p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, figcaption, dt, dd";
const CONTROL_SELECTOR = "button, [role='button'], select, textarea";
const BILINGUAL_CLASS = "mtt-bilingual-block";
const BILINGUAL_STYLE_ID = "mtt-bilingual-style";

const MAX_TEXT_NODES = 6000; // stop scanning very large pages
const MAX_BATCH_BYTES = 700;
const MAX_REQUESTS = 2000;
const MAX_DURATION_MS = 120 * 1000;
const BATCH_PAUSE_MS = 80;
const NODE_REQUEST_WINDOW = 4;
const MAX_CONSECUTIVE_FAILURES = 3;

let isTranslated = false;
let originals = []; // [{ node, text }] for replace mode revert
let busy = false;
let requestCount = 0;
let consecutiveFailures = 0;
let aborted = false;
let cancelled = false;
let startedAt = 0;
let batchingUseless = false;
const encoder = new TextEncoder();
const byteLen = (text) => encoder.encode(text).length;

export async function togglePageTranslate(setting) {
  if (busy) {
    cancelled = true;
    revertPage();
    return;
  }
  busy = true;
  try {
    if (isTranslated) {
      revertPage();
    } else {
      await translatePage(setting);
    }
  } catch (e) {
    console.log(e);
  } finally {
    busy = false;
  }
}

export function isPageTranslated() {
  return isTranslated;
}

export function cleanupPageTranslate() {
  cancelled = true;
  revertPage();
}

function ensureBilingualStyle() {
  if (document.getElementById(BILINGUAL_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = BILINGUAL_STYLE_ID;
  style.textContent = `
    .${BILINGUAL_CLASS} {
      display: block !important;
      margin-top: 4px !important;
      margin-bottom: 4px !important;
      padding: 3px 8px !important;
      border-inline-start: 3px solid rgba(33, 150, 243, 0.75) !important;
      background: rgba(33, 150, 243, 0.06) !important;
      border-radius: 0 4px 4px 0 !important;
      font-size: 0.94em !important;
      line-height: 1.55 !important;
      color: inherit !important;
      opacity: 0.92 !important;
      white-space: pre-wrap !important;
      word-break: break-word !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

function isInsideSkippedContainer(el) {
  if (!el) return true;
  if (el.isContentEditable) return true;
  if (el.closest("#mttContainer, #mtt-autoreader-bar, [data-mtt='1']")) {
    return true;
  }
  if (el.closest("pre, code, script, style, noscript, svg")) {
    return true;
  }
  return false;
}

function isInline(node, cache) {
  if (node.nodeType !== Node.ELEMENT_NODE) return true;
  if (!cache.has(node)) {
    // hidden elements count as inline so they don't split a sentence
    const inline =
      /^(inline|ruby|contents|none)/.test(getComputedStyle(node).display) &&
      !node.querySelector(`div, ${BLOCK_SELECTOR}`);
    cache.set(node, inline);
  }
  return cache.get(node);
}

// text the reader sees, without form controls
function getVisibleText(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  if (node.tagName === "BR") return " ";
  if (node.matches(`script, style, noscript, ${CONTROL_SELECTOR}`)) return "";
  if (getComputedStyle(node).display === "none") return "";
  return Array.from(node.childNodes, getVisibleText).join("");
}

// One item per run of inline siblings, so text next to a nested list or placed
// directly in a div is translated too. The translation goes after `end`.
function collectBilingualBlocks() {
  const blocks = [];
  const seen = new Set();
  const inlineCache = new Map();
  for (const node of collectTextNodes()) {
    if (node.parentElement.closest(CONTROL_SELECTOR)) continue;
    let top = node;
    while (
      top.parentElement !== document.body &&
      isInline(top.parentElement, inlineCache)
    ) {
      top = top.parentElement;
    }
    if (seen.has(top)) continue;
    seen.add(top);
    if (top.parentElement.checkVisibility?.() === false) continue;

    const run = [top];
    let sibling = top;
    while ((sibling = sibling.previousSibling) && isInline(sibling, inlineCache)) {
      run.push(sibling);
      seen.add(sibling);
    }
    run.reverse();
    sibling = top;
    while ((sibling = sibling.nextSibling) && isInline(sibling, inlineCache)) {
      run.push(sibling);
      seen.add(sibling);
    }

    const text = run.map(getVisibleText).join("").replace(/\s+/g, " ").trim();
    // Skip pure numbers/punctuation
    if (text.length < 2 || !/[\p{L}]/u.test(text)) continue;
    blocks.push({ end: run[run.length - 1], text });
  }
  return blocks;
}

function collectTextNodes() {
  if (!document.body) return [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (!node.nodeValue || !node.nodeValue.trim()) {
        return NodeFilter.FILTER_REJECT;
      }
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      if (isInsideSkippedContainer(parent)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  let node;
  while ((node = walker.nextNode())) {
    nodes.push(node);
    if (nodes.length >= MAX_TEXT_NODES) break;
  }
  return nodes;
}

function canRequest() {
  return (
    !aborted &&
    !cancelled &&
    requestCount < MAX_REQUESTS &&
    Date.now() - startedAt < MAX_DURATION_MS
  );
}

function abortRun(reason) {
  if (aborted) return;
  aborted = true;
  console.log("MouseTooltipTranslator: page translate stopped - " + reason);
}

function noteResult(ok, trackConsecutive) {
  requestCount++;
  if (!trackConsecutive) return;
  noteOutcome(ok);
}

function noteOutcome(ok) {
  if (ok) {
    consecutiveFailures = 0;
    return;
  }
  consecutiveFailures++;
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
    abortRun("the translator engine kept failing");
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestOnce(text, targetLang, trackConsecutive = true) {
  if (!canRequest()) return null;
  try {
    const res = await util.requestTranslate(text, "auto", targetLang, "null");
    const ok = Boolean(res && !res.isBroken && res.targetText);
    noteResult(ok, trackConsecutive);
    return ok ? res : null;
  } catch (e) {
    console.log(e);
    noteResult(false, trackConsecutive);
    return null;
  }
}

function splitLongText(text, maxBytes) {
  const pieces = [];
  let rest = text;
  while (byteLen(rest) > maxBytes) {
    let end = Math.min(rest.length, maxBytes);
    while (end > 1 && byteLen(rest.slice(0, end)) > maxBytes) {
      end = Math.floor(end * 0.8);
    }
    if (end > 1 && /[\uD800-\uDBFF]/.test(rest[end - 1])) {
      end -= 1;
    }
    const spaceAt = rest.lastIndexOf(" ", end);
    const atSpace = spaceAt > 0;
    const cut = atSpace ? spaceAt : end;
    pieces.push({ text: rest.slice(0, cut), separator: atSpace ? " " : "" });
    rest = rest.slice(atSpace ? cut + 1 : cut);
  }
  if (rest) pieces.push({ text: rest, separator: "" });
  return pieces;
}

async function translateLongText(text, targetLang) {
  let out = "";
  for (const piece of splitLongText(text, MAX_BATCH_BYTES)) {
    if (!canRequest()) return null;
    const r = await requestOnce(piece.text, targetLang);
    if (!r) return null;
    out += r.targetText + piece.separator;
  }
  return out;
}

async function translatePage(setting) {
  const targetLang = setting["translateTarget"];
  const mode = setting["pageTranslateMode"] || "bilingual";

  isTranslated = true;
  originals = [];
  requestCount = 0;
  consecutiveFailures = 0;
  aborted = false;
  cancelled = false;
  batchingUseless = false;
  startedAt = Date.now();

  if (mode === "bilingual") {
    ensureBilingualStyle();
    await runBatchedItems(
      collectBilingualBlocks(),
      (item) => item.text,
      (item, translated) => insertBilingualBlock(item, translated, targetLang),
      targetLang
    );
    return;
  }

  const nodes = collectTextNodes();
  await runBatchedItems(
    nodes,
    (node) => node.nodeValue,
    (node, translated) => replaceText(node, translated),
    targetLang
  );
}

async function runBatchedItems(items, getText, applyTranslation, targetLang) {
  let batch = [];
  let len = 0;
  let stoppedEarly = false;

  for (const item of items) {
    if (!canRequest()) {
      stoppedEarly = true;
      break;
    }
    const text = getText(item);
    const size = byteLen(text);
    if (len + size > MAX_BATCH_BYTES && batch.length) {
      await translateBatch(batch, getText, applyTranslation, targetLang);
      await wait(BATCH_PAUSE_MS);
      batch = [];
      len = 0;
    }
    if (size > MAX_BATCH_BYTES) {
      const translated = await translateLongText(text, targetLang);
      if (translated) applyTranslation(item, translated);
      await wait(BATCH_PAUSE_MS);
      continue;
    }
    batch.push(item);
    len += size;
  }

  if (batch.length) {
    if (canRequest()) {
      await translateBatch(batch, getText, applyTranslation, targetLang);
    } else {
      stoppedEarly = true;
    }
  }

  if (stoppedEarly && !aborted && !cancelled) {
    console.log(
      "MouseTooltipTranslator: page translate stopped early (request or time budget); the rest of the page was left untranslated"
    );
  }
}

async function translateBatch(group, getText, applyTranslation, targetLang) {
  let parts = null;
  if (!batchingUseless || group.length === 1) {
    const joined = group
      .map((item) => getText(item).replace(/\n/g, " "))
      .join("\n");
    const res = await requestOnce(joined, targetLang);
    if (res) {
      const split = res.targetText.split("\n");
      if (split.length === group.length) {
        parts = split;
      } else if (split.length === 1 && group.length > 1) {
        batchingUseless = true;
      }
    }
  }

  if (parts) {
    group.forEach((item, i) => applyTranslation(item, parts[i]));
    return;
  }

  await runWithWindow(group, NODE_REQUEST_WINDOW, async (item) => {
    if (!canRequest()) return false;
    const r = await requestOnce(getText(item), targetLang, false);
    if (!r) return false;
    applyTranslation(item, r.targetText);
    return true;
  });
}

async function runWithWindow(items, windowSize, fn) {
  for (let i = 0; i < items.length; i += windowSize) {
    if (!canRequest()) return;
    const slice = items.slice(i, i + windowSize);
    const results = await Promise.all(slice.map((item) => fn(item)));
    if (results.length) {
      noteOutcome(results.some(Boolean));
    }
    await wait(BATCH_PAUSE_MS);
  }
}

function insertBilingualBlock({ end, text }, translated, targetLang) {
  if (!isTranslated || !end.isConnected || !translated || !translated.trim()) return;
  // Avoid duplicating if the translated text is identical to original
  if (text.toLowerCase() === translated.trim().toLowerCase()) return;

  const span = document.createElement("span");
  span.className = `${BILINGUAL_CLASS} notranslate`;
  span.setAttribute("translate", "no");
  span.setAttribute("data-mtt", "1");
  span.setAttribute("contenteditable", "false");
  span.setAttribute("dir", getRtlDir(targetLang));
  span.textContent = translated.trim();
  end.after(span);
}

function replaceText(node, translated) {
  if (!isTranslated || !node.isConnected || translated == null) return;
  const text = node.nodeValue;
  // engines trim the text, which would glue it to the inline neighbors
  node.nodeValue =
    text.match(/^\s*/)[0] + translated.trim() + text.match(/\s*$/)[0];
  originals.push({ node, text, translated: node.nodeValue });
}

function revertPage() {
  for (const el of document.querySelectorAll(`.${BILINGUAL_CLASS}`)) {
    el.remove();
  }
  for (const { node, text, translated } of originals) {
    // keep what the page itself wrote in the meantime
    if (node.nodeValue === translated) node.nodeValue = text;
  }
  originals = [];
  isTranslated = false;
}
