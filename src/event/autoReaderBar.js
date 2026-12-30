// Floating control bar for Auto Reader (#180):
// Provides on-screen Prev / Play-Pause / Next / Speed -/+ / Stop controls
// with strictly scoped CSS and editor-safe attributes.

const BAR_ID = "mtt-autoreader-bar";
const STYLE_ID = "mtt-autoreader-bar-style";

let callbacks = {};
let isPausedState = false;

function ensureBarStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    #${BAR_ID} {
      position: fixed !important;
      bottom: 22px !important;
      left: 50% !important;
      transform: translateX(-50%) !important;
      z-index: 2147483645 !important;
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      padding: 6px 12px !important;
      border-radius: 999px !important;
      background: rgba(15, 23, 42, 0.92) !important;
      color: #f8fafc !important;
      border: 1px solid rgba(148, 163, 184, 0.35) !important;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35) !important;
      backdrop-filter: blur(8px) !important;
      font: 500 13px/1 system-ui, -apple-system, sans-serif !important;
      user-select: none !important;
    }
    #${BAR_ID} button {
      background: rgba(255, 255, 255, 0.1) !important;
      color: #f8fafc !important;
      border: none !important;
      border-radius: 999px !important;
      min-width: 28px !important;
      height: 28px !important;
      padding: 0 8px !important;
      cursor: pointer !important;
      font: 600 13px/1 system-ui, -apple-system, sans-serif !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      transition: background 0.15s ease !important;
    }
    #${BAR_ID} button:hover {
      background: rgba(59, 130, 246, 0.45) !important;
    }
    #${BAR_ID} button.mtt-ar-stop:hover {
      background: rgba(239, 68, 68, 0.65) !important;
    }
    #${BAR_ID} .mtt-ar-badge {
      padding: 0 6px !important;
      font-size: 12px !important;
      color: #93c5fd !important;
      white-space: nowrap !important;
    }
    #${BAR_ID} .mtt-ar-divider {
      width: 1px !important;
      height: 16px !important;
      background: rgba(148, 163, 184, 0.3) !important;
      margin: 0 2px !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

export function showAutoReaderBar(handlers = {}, state = {}) {
  callbacks = handlers;
  isPausedState = Boolean(state.isPaused);
  ensureBarStyle();

  let bar = document.getElementById(BAR_ID);
  if (!bar) {
    bar = document.createElement("div");
    bar.id = BAR_ID;
    bar.className = "notranslate";
    bar.setAttribute("translate", "no");
    bar.setAttribute("data-mtt", "1");
    bar.setAttribute("contenteditable", "false");

    const makeBtn = (label, title, className, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.title = title;
      if (className) btn.className = className;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick?.();
      });
      return btn;
    };

    const prevBtn = makeBtn("⏮", "Previous paragraph (←)", "", () =>
      callbacks.onPrev?.()
    );
    const pauseBtn = makeBtn("⏸", "Pause / Resume", "mtt-ar-pause", () => {
      isPausedState = !isPausedState;
      pauseBtn.textContent = isPausedState ? "▶" : "⏸";
      callbacks.onPauseResume?.(isPausedState);
    });
    const nextBtn = makeBtn("⏭", "Next paragraph (→)", "", () =>
      callbacks.onNext?.()
    );

    const div1 = document.createElement("span");
    div1.className = "mtt-ar-divider";

    const slowBtn = makeBtn("-", "Slower (↓)", "", () =>
      callbacks.onSpeedDelta?.(-0.1)
    );
    const speedBadge = document.createElement("span");
    speedBadge.className = "mtt-ar-badge mtt-ar-speed";
    speedBadge.textContent = `${Number(state.rate || 1.0).toFixed(1)}x`;

    const fastBtn = makeBtn("+", "Faster (↑)", "", () =>
      callbacks.onSpeedDelta?.(0.1)
    );

    const div2 = document.createElement("span");
    div2.className = "mtt-ar-divider";

    const posBadge = document.createElement("span");
    posBadge.className = "mtt-ar-badge mtt-ar-pos";
    posBadge.textContent = state.positionText || "Reading";

    const stopBtn = makeBtn("✕", "Stop Auto Reader (Esc)", "mtt-ar-stop", () =>
      callbacks.onStop?.()
    );

    bar.append(
      prevBtn,
      pauseBtn,
      nextBtn,
      div1,
      slowBtn,
      speedBadge,
      fastBtn,
      div2,
      posBadge,
      stopBtn
    );
    document.documentElement.appendChild(bar);
  }

  updateAutoReaderBar(state);
}

export function updateAutoReaderBar(state = {}) {
  const bar = document.getElementById(BAR_ID);
  if (!bar) return;

  if (state.rate != null) {
    const speedEl = bar.querySelector(".mtt-ar-speed");
    if (speedEl) speedEl.textContent = `${Number(state.rate).toFixed(1)}x`;
  }
  if (state.positionText != null) {
    const posEl = bar.querySelector(".mtt-ar-pos");
    if (posEl) posEl.textContent = state.positionText;
  }
  if (state.isPaused != null) {
    isPausedState = Boolean(state.isPaused);
    const pauseEl = bar.querySelector(".mtt-ar-pause");
    if (pauseEl) pauseEl.textContent = isPausedState ? "▶" : "⏸";
  }
}

export function hideAutoReaderBar() {
  isPausedState = false;
  document.getElementById(BAR_ID)?.remove();
}
