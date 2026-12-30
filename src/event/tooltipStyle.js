// css injected in the page, built from the settings

function getFontPrefix(setting) {
  // user font prepended to the family stack (#86). Quote named fonts (may contain
  // spaces) but leave CSS generic families (sans-serif, ...) unquoted so they work.
  var customFont = setting["tooltipFontFamily"];
  var genericFonts = ["sans-serif", "serif", "monospace", "cursive", "fantasy", "system-ui"];
  return customFont
    ? (genericFonts.includes(customFont) ? customFont : `"${customFont}"`) + ","
    : "";
}

export function getTooltipStyle(setting) {
  var isTopRight = setting["tooltipPosition"] == "topright";
  // top-right mode anchors the (empty) container at the corner; other modes use
  // the 1000px-wide box centered on the cursor via setTooltipPosition's transform.
  var containerPosCss = isTopRight
    ? `top: 12px !important; right: 12px !important; left: auto !important; width: auto !important; margin: 0 !important;`
    : `left: 0 !important; top: 0 !important; width: 1000px !important; margin: 0px !important; margin-left: -500px !important;`;
  var fontPrefix = getFontPrefix(setting);

  return `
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
    .tippy-box[data-theme~="ocr"] .tippy-content,
    .tippy-box[data-theme~="transparent"] .tippy-content{
      padding: 2px 4px !important;
    }
    .tippy-box[data-theme~="ocr"]{
      backdrop-filter: blur(${setting["tooltipBackgroundBlur"]}px) !important;
      background-color: ${getOpaqueColor(setting["tooltipBackgroundColor"])} !important;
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
    }`;
}

// the text of the image must not show through its translation
function getOpaqueColor(color) {
  return String(color).replace(/^(#[0-9a-f]{6})[0-9a-f]{2}$/i, "$1");
}

export function getSubtitleStyle(setting) {
  var fontPrefix = getFontPrefix(setting);

  return `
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
      justify-content: center !important;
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
      width: 2em;
      margin-right: -2em; /* the drag handle must not push the first line off center */
      vertical-align: top;
      opacity:0;
      transition: opacity 0.7s ease-in-out;
    }
    .ytp-caption-segment{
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
  `;
}
