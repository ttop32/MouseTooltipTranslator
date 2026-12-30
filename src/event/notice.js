// small status message at the bottom of the page
var notice;
var hideTimer;

export function showNotice(text, duration) {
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
      pointerEvents: "none",
    });
    document.documentElement.appendChild(notice);
  }
  notice.textContent = text;
  clearTimeout(hideTimer);
  if (duration) {
    hideTimer = setTimeout(hideNotice, duration);
  }
}

export function hideNotice() {
  clearTimeout(hideTimer);
  notice?.remove();
  notice = null;
}
