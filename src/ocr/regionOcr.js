// Interactive Region / Snipping OCR overlay:
// Allows dragging a selection rectangle anywhere on the viewport (videos,
// canvas, infographics, images), captures the visible tab via background,
// crops the selected region, runs Tesseract OCR through the existing OCR
// iframe pipeline, translates the recognized text, and displays a floating
// result card with Copy & TTS controls.

import * as util from "/src/util";
import { recognizeBase64Region } from "/src/ocr/ocrView.js";
import { getRtlDir } from "/src/util/lang.js";
import * as i18n from "/src/util/i18n.js";

const OVERLAY_ID = "mtt-region-ocr-overlay";
const RESULT_ID = "mtt-region-ocr-result";
const STYLE_ID = "mtt-region-ocr-style";

let cancelSelection = null;

const CARD_CSS = `
  .mtt-region-card {
    max-width: 420px;
    min-width: 240px;
    background: #1e293b;
    color: #f8fafc;
    border: 1px solid rgba(148, 163, 184, 0.35);
    border-radius: 10px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
    font: 400 14px/1.55 system-ui, -apple-system, sans-serif;
    padding: 10px 12px;
  }
  .mtt-region-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
    font-size: 12px;
    font-weight: 600;
    color: #93c5fd;
  }
  .mtt-region-actions {
    display: flex;
    gap: 6px;
  }
  button {
    background: rgba(255, 255, 255, 0.1);
    color: #f8fafc;
    border: none;
    border-radius: 6px;
    padding: 3px 8px;
    font-size: 12px;
    cursor: pointer;
  }
  button:hover {
    background: rgba(255, 255, 255, 0.22);
  }
  .mtt-region-translated {
    font-size: 14px;
    color: #ffffff;
    margin-bottom: 6px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .mtt-region-source {
    font-size: 12px;
    color: #cbd5e1;
    border-top: 1px solid rgba(148, 163, 184, 0.25);
    padding-top: 6px;
    white-space: pre-wrap;
    word-break: break-word;
  }
`;

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    #${OVERLAY_ID} {
      position: fixed !important;
      inset: 0 !important;
      z-index: 2147483646 !important;
      cursor: crosshair !important;
      background: rgba(15, 23, 42, 0.22) !important;
      user-select: none !important;
    }
    #${OVERLAY_ID} .mtt-region-hint {
      position: fixed !important;
      top: 16px !important;
      left: 50% !important;
      transform: translateX(-50%) !important;
      background: rgba(15, 23, 42, 0.9) !important;
      color: #fff !important;
      font: 500 13px/1.4 system-ui, -apple-system, sans-serif !important;
      padding: 6px 14px !important;
      border-radius: 999px !important;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25) !important;
      pointer-events: none !important;
    }
    #${OVERLAY_ID} .mtt-region-box {
      position: fixed !important;
      border: 2px solid #2196f3 !important;
      background: rgba(33, 150, 243, 0.14) !important;
      box-shadow: 0 0 0 9999px rgba(15, 23, 42, 0.28) !important;
      pointer-events: none !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

export function cancelRegionOcr() {
  cancelSelection?.();
}

export function closeRegionOcrResult() {
  document.getElementById(RESULT_ID)?.remove();
}

export function startRegionOcr(setting) {
  if (cancelSelection) {
    cancelRegionOcr();
    return;
  }
  ensureStyles();
  closeRegionOcrResult();
  // take the focus back from an iframe so Esc reaches this frame
  if (document.activeElement?.tagName === "IFRAME") {
    document.activeElement.blur();
  }
  window.focus();

  const overlay = document.createElement("div");
  overlay.id = OVERLAY_ID;
  overlay.className = "notranslate";
  overlay.setAttribute("data-mtt", "1");
  overlay.setAttribute("contenteditable", "false");

  const hint = document.createElement("div");
  hint.className = "mtt-region-hint";
  hint.textContent =
    i18n.getMessage("Drag_to_select_region_for_OCR") ||
    "Drag to select region for OCR · Esc to cancel";
  overlay.appendChild(hint);

  const box = document.createElement("div");
  box.className = "mtt-region-box";
  box.style.display = "none";
  overlay.appendChild(box);

  let startX = 0;
  let startY = 0;
  let dragging = false;

  const onKeyDown = (e) => {
    if (e.code === "Escape") {
      e.preventDefault();
      cleanup();
    }
  };

  const cleanup = () => {
    cancelSelection = null;
    window.removeEventListener("keydown", onKeyDown, true);
    overlay.remove();
  };

  cancelSelection = cleanup;

  overlay.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    box.style.display = "block";
    box.style.left = `${startX}px`;
    box.style.top = `${startY}px`;
    box.style.width = "0px";
    box.style.height = "0px";
  });

  overlay.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const left = Math.min(startX, e.clientX);
    const top = Math.min(startY, e.clientY);
    const width = Math.abs(e.clientX - startX);
    const height = Math.abs(e.clientY - startY);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;
  });

  overlay.addEventListener("mouseup", async (e) => {
    if (!dragging) return;
    dragging = false;
    const rect = {
      left: Math.min(startX, e.clientX),
      top: Math.min(startY, e.clientY),
      width: Math.abs(e.clientX - startX),
      height: Math.abs(e.clientY - startY),
    };
    cleanup();
    if (rect.width < 10 || rect.height < 10) return;

    await runRegionCaptureAndOcr(rect, setting);
  });

  window.addEventListener("keydown", onKeyDown, true);
  document.documentElement.appendChild(overlay);
}

async function runRegionCaptureAndOcr(rect, setting) {
  closeRegionOcrResult();

  // Wait two animation frames so the overlay is fully repainted out before capture
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  try {
    const captureRes = await util.sendMessage({ type: "captureVisibleTab" });
    if (!captureRes?.dataUrl) {
      showResultCard(rect, {
        error: "Could not capture screen area. Try again on a normal web page.",
      });
      return;
    }

    // shown only now, so the card itself is not captured
    showResultCard(rect, { loading: true });
    const croppedDataUrl = await cropImageDataUrl(captureRes.dataUrl, rect);
    const ocrText = await recognizeBase64Region(croppedDataUrl, setting);
    if (!ocrText || !ocrText.trim()) {
      showResultCard(rect, {
        error:
          i18n.getMessage("No_text_found_with_this_OCR_language") ||
          "No text found with this OCR language",
      });
      return;
    }

    const translated = await util.requestTranslate(
      ocrText,
      setting["translateSource"],
      setting["translateTarget"],
      setting["translateReverseTarget"]
    );

    showResultCard(rect, {
      sourceText: ocrText,
      targetText:
        (!translated?.isBroken && translated?.targetText) || ocrText,
      sourceLang: translated?.sourceLang || setting["translateSource"],
      targetLang: translated?.targetLang || setting["translateTarget"],
    });
  } catch (err) {
    console.log("Region OCR error:", err);
    showResultCard(rect, {
      error: "Region OCR failed. Please try selecting a clearer text area.",
    });
  }
}

function cropImageDataUrl(dataUrl, rect) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scaleX = img.naturalWidth / window.innerWidth;
      const scaleY = img.naturalHeight / window.innerHeight;
      const sx = Math.max(0, Math.round(rect.left * scaleX));
      const sy = Math.max(0, Math.round(rect.top * scaleY));
      const sw = Math.max(1, Math.round(rect.width * scaleX));
      const sh = Math.max(1, Math.round(rect.height * scaleY));

      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function showResultCard(rect, state) {
  closeRegionOcrResult();

  // The card shows text from a screen capture, which can include frames the page
  // is not allowed to read, so it lives in a closed shadow root.
  const card = document.createElement("div");
  card.id = RESULT_ID;
  const root = card.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = CARD_CSS;
  const body = document.createElement("div");
  body.className = "mtt-region-card";
  root.append(style, body);
  card.className = "notranslate";
  card.setAttribute("translate", "no");
  card.setAttribute("data-mtt", "1");
  card.setAttribute("contenteditable", "false");

  const left = Math.min(Math.max(12, rect.left), window.innerWidth - 320);
  const top = Math.min(
    Math.max(12, rect.top + rect.height + 10),
    window.innerHeight - 180
  );
  card.style.setProperty("position", "fixed", "important");
  card.style.setProperty("z-index", "2147483647", "important");
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;

  const header = document.createElement("div");
  header.className = "mtt-region-header";
  const title = document.createElement("span");
  title.textContent = "Region OCR";
  header.appendChild(title);

  const actions = document.createElement("div");
  actions.className = "mtt-region-actions";

  if (state.targetText) {
    const copyBtn = document.createElement("button");
    copyBtn.textContent = "Copy";
    copyBtn.onclick = () => {
      navigator.clipboard?.writeText(state.targetText);
      copyBtn.textContent = "Copied!";
      setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
    };
    actions.appendChild(copyBtn);

    const speakBtn = document.createElement("button");
    speakBtn.textContent = "Speak";
    speakBtn.onclick = () => {
      util.requestTTSSingle(state.targetText, state.targetLang);
    };
    actions.appendChild(speakBtn);
  }

  const closeBtn = document.createElement("button");
  closeBtn.textContent = "✕";
  closeBtn.onclick = () => card.remove();
  actions.appendChild(closeBtn);

  header.appendChild(actions);
  body.appendChild(header);

  if (state.loading) {
    const loadingEl = document.createElement("div");
    loadingEl.className = "mtt-region-translated";
    loadingEl.textContent =
      i18n.getMessage("Reading_image_text") || "Reading image text";
    body.appendChild(loadingEl);
  } else if (state.error) {
    const errEl = document.createElement("div");
    errEl.className = "mtt-region-translated";
    errEl.textContent = state.error;
    body.appendChild(errEl);
  } else {
    const transEl = document.createElement("div");
    transEl.className = "mtt-region-translated";
    transEl.setAttribute("dir", getRtlDir(state.targetLang));
    transEl.textContent = state.targetText;
    body.appendChild(transEl);

    const srcEl = document.createElement("div");
    srcEl.className = "mtt-region-source";
    srcEl.setAttribute("dir", getRtlDir(state.sourceLang));
    srcEl.textContent = state.sourceText;
    body.appendChild(srcEl);
  }

  document.documentElement.appendChild(card);
}
