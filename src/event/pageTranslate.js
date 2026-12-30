// Full-page translation (#177) with Bilingual / Immersive paragraph mode
// and legacy in-place replace mode.
//
// Toggle: translate page paragraphs (bilingual mode) or visible text nodes
// (replace mode); toggle again to cleanly restore the original page.
// The text nearest to the screen goes first, text added later is picked up too.
import * as util from "/src/util";
import { getRtlDir } from "/src/util/lang.js";
import * as i18n from "/src/util/i18n.js";
import { showNotice, hideNotice } from "/src/event/notice.js";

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

const MAX_TEXT_NODES = 20000; // stop scanning very large pages
const MAX_BATCH_BYTES = 700;
const MAX_REQUESTS = 2000;
const MAX_WORKERS = 3;
const MAX_TRIES = 3; // for text that keeps changing, such as a counter
const BATCH_PAUSE_MS = 80;
const RESCAN_DELAY_MS = 1000;
const MAX_CONSECUTIVE_FAILURES = 3;

let current = null; // state of the translated page, null for the original page
const encoder = new TextEncoder();
const byteLen = (text) => encoder.encode(text).length;

export function togglePageTranslate(setting) {
  current ? revertPage() : translatePage(setting);
}

export function isPageTranslated() {
  return Boolean(current);
}

export function cleanupPageTranslate() {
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
  if (el.closest("#mttContainer, #mtt-autoreader-bar, [data-mtt='1'], [data-tippy-root].notranslate")) {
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
    blocks.push({ node: run[run.length - 1], text });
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

function translatePage(setting) {
  const run = {
    targetLang: setting["translateTarget"],
    isBilingual: (setting["pageTranslateMode"] || "bilingual") === "bilingual",
    known: new WeakMap(), // node -> its latest item
    pending: [],
    failed: [],
    changed: [], // items of the replace mode, to restore them
    total: 0,
    workers: 0,
    requestCount: 0,
    consecutiveFailures: 0,
    error: "",
    isStopped: false,
    isFirstPass: true,
    batchingUseless: false,
  };
  current = run;
  if (run.isBilingual) {
    ensureBilingualStyle();
  }
  run.observer = new MutationObserver((records) => {
    if (run.rescanTimer || records.every(isOwnMutation)) return;
    run.rescanTimer = setTimeout(() => {
      run.rescanTimer = null;
      scanPage(run);
    }, RESCAN_DELAY_MS);
  });
  run.observer.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  scanPage(run);
}

function isOwnMutation({ type, addedNodes, removedNodes }) {
  return (
    type === "childList" &&
    [...addedNodes, ...removedNodes].every((node) => node.dataset?.mtt)
  );
}

function scanPage(run) {
  const items = run.isBilingual
    ? collectBilingualBlocks()
    : collectTextNodes()
        .filter((node) => /\p{L}/u.test(node.nodeValue))
        .map((node) => ({ node, text: node.nodeValue }));
  for (const item of items) {
    const prev = run.known.get(item.node);
    if (
      prev &&
      (prev.text === item.text ||
        prev.translated === item.text ||
        prev.tries >= MAX_TRIES)
    ) {
      continue;
    }
    prev?.span?.remove();
    run.pending = run.pending.filter((other) => other !== prev);
    run.failed = run.failed.filter((other) => other !== prev);
    item.tries = (prev?.tries || 0) + 1;
    item.order = run.total++;
    run.known.set(item.node, item);
    run.pending.push(item);
  }
  startWorkers(run);
}

function startWorkers(run) {
  while (run.workers < MAX_WORKERS && run.pending.length && canRequest(run)) {
    run.workers++;
    work(run)
      .catch((e) => console.log(e))
      .finally(() => {
        run.workers--;
        if (!run.workers && run === current) finishPass(run);
      });
  }
}

async function work(run) {
  while (canRequest(run)) {
    const batch = takeNearestBatch(run);
    if (!batch.length) return;
    showProgress(run);
    await translateBatch(run, batch);
    await wait(BATCH_PAUSE_MS);
  }
}

// next items to translate, the ones on the screen first
function takeNearestBatch(run) {
  run.pending = run.pending.filter(({ node }) => node.isConnected);
  const distance = new Map(
    run.pending.map((item) => {
      const { node } = item;
      const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      const { top, bottom } = el.getBoundingClientRect();
      return [item, Math.max(0, top - window.innerHeight, -bottom)];
    })
  );
  run.pending.sort((a, b) => distance.get(a) - distance.get(b));
  let size = 0;
  let count = 0;
  for (const { text } of run.pending) {
    size += byteLen(text);
    if (count && size > MAX_BATCH_BYTES) break;
    count++;
  }
  return run.pending.splice(0, count).sort((a, b) => a.order - b.order);
}

function showProgress(run) {
  // later passes are small, a bar for each of them would only flicker
  if (!run.isFirstPass || run !== current || run.isStopped) return;
  const label = i18n.getMessage("Translating") || "Translating";
  showNotice(`${label} ${run.total - run.pending.length}/${run.total}`, 0, [
    {
      text: i18n.getMessage("Stop") || "Stop",
      onClick: () => stopPage(run),
    },
  ]);
}

function finishPass(run) {
  if (run.isStopped) return;
  const remain = run.pending.length + run.failed.length;
  if (remain) {
    const label = i18n.getMessage("Not_translated") || "Not translated";
    showNotice(
      `${label} ${remain}/${run.total}` + (run.error ? ` (${run.error})` : ""),
      0,
      [
        {
          text: i18n.getMessage("Retry") || "Retry",
          onClick: () => retryPage(run),
        },
        { text: "✕", onClick: hideNotice },
      ]
    );
  } else if (run.isFirstPass) {
    hideNotice();
  }
  run.isFirstPass = false;
}

function stopPage(run) {
  run.isStopped = true;
  stopObserving(run);
  hideNotice();
}

function retryPage(run) {
  run.pending.push(...run.failed);
  run.failed = [];
  run.requestCount = 0;
  run.consecutiveFailures = 0;
  run.isFirstPass = true;
  startWorkers(run);
}

function stopObserving(run) {
  run.observer.disconnect();
  clearTimeout(run.rescanTimer);
}

function canRequest(run) {
  return (
    run === current &&
    !run.isStopped &&
    run.requestCount < MAX_REQUESTS &&
    run.consecutiveFailures < MAX_CONSECUTIVE_FAILURES
  );
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestOnce(run, text) {
  if (!canRequest(run)) return null;
  run.requestCount++;
  const res = await util
    .requestTranslate(text, "auto", run.targetLang, "null")
    .catch((e) => console.log(e));
  const ok = Boolean(res && !res.isBroken && res.targetText);
  run.consecutiveFailures = ok ? 0 : run.consecutiveFailures + 1;
  run.error = ok ? "" : res?.targetText || "";
  return ok ? res.targetText : null;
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

async function translateText(run, text) {
  let out = "";
  for (const piece of splitLongText(text, MAX_BATCH_BYTES)) {
    const translated = await requestOnce(run, piece.text);
    if (!translated) return null;
    out += translated + piece.separator;
  }
  return out;
}

async function translateBatch(run, batch) {
  if (batch.length > 1 && !run.batchingUseless) {
    const joined = batch.map(({ text }) => text.replace(/\n/g, " ")).join("\n");
    const lines = (await requestOnce(run, joined))?.split("\n");
    if (lines?.length === batch.length) {
      batch.forEach((item, i) => applyTranslation(run, item, lines[i]));
      return;
    }
    if (lines?.length === 1) {
      run.batchingUseless = true; // this engine joins the lines
    }
  }
  for (const item of batch) {
    const translated = await translateText(run, item.text);
    if (translated) {
      applyTranslation(run, item, translated);
    } else {
      run.failed.push(item);
    }
  }
}

function applyTranslation(run, item, translated) {
  const { node, text } = item;
  if (
    run !== current ||
    run.known.get(node) !== item || // the page changed the text meanwhile
    !node.isConnected ||
    !translated.trim()
  ) {
    return;
  }
  if (!run.isBilingual) {
    if (node.nodeValue !== text) return;
    // engines trim the text, which would glue it to the inline neighbors
    item.translated =
      text.match(/^\s*/)[0] + translated.trim() + text.match(/\s*$/)[0];
    node.nodeValue = item.translated;
    run.changed.push(item);
    return;
  }
  // Avoid duplicating if the translated text is identical to original
  if (text.toLowerCase() === translated.trim().toLowerCase()) return;

  const span = document.createElement("span");
  span.className = `${BILINGUAL_CLASS} notranslate`;
  span.setAttribute("translate", "no");
  span.setAttribute("data-mtt", "1");
  span.setAttribute("contenteditable", "false");
  span.setAttribute("dir", getRtlDir(run.targetLang));
  span.textContent = translated.trim();
  node.after(span);
  item.span = span;
}

function revertPage() {
  const run = current;
  if (!run) return;
  current = null;
  stopObserving(run);
  hideNotice();
  for (const el of document.querySelectorAll(`.${BILINGUAL_CLASS}`)) {
    el.remove();
  }
  for (const { node, text, translated } of run.changed) {
    // keep what the page itself wrote in the meantime
    if (node.nodeValue === translated) node.nodeValue = text;
  }
}
