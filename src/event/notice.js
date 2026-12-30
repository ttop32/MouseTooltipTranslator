// small status message at the bottom of the page
var notice;
var hideTimer;

// actions: [{text, onClick}] shown as buttons
export function showNotice(text, duration, actions = []) {
  if (!notice) {
    notice = document.createElement("div");
    notice.className = "notranslate";
    notice.setAttribute("role", "status");
    notice.setAttribute("data-mtt", "1");
    Object.assign(notice.style, {
      position: "fixed",
      bottom: "16px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      padding: "6px 14px",
      borderRadius: "8px",
      background: "rgba(15, 23, 42, 0.9)",
      color: "#fff",
      font: "500 13px/1.4 system-ui, sans-serif",
    });
    document.documentElement.appendChild(notice);
  }
  notice.style.pointerEvents = actions.length ? "auto" : "none";
  notice.replaceChildren(text, ...actions.map(createButton));
  clearTimeout(hideTimer);
  if (duration) {
    hideTimer = setTimeout(hideNotice, duration);
  }
}

function createButton({ text, onClick }) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  Object.assign(button.style, {
    marginInlineStart: "10px",
    padding: "2px 8px",
    border: "none",
    borderRadius: "6px",
    background: "rgba(255, 255, 255, 0.18)",
    color: "#fff",
    font: "inherit",
    cursor: "pointer",
  });
  button.addEventListener("click", onClick);
  return button;
}

export function hideNotice() {
  clearTimeout(hideTimer);
  notice?.remove();
  notice = null;
}
