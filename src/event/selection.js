/**
 * Selection related functions
 */
import $ from "jquery";
import { debounce } from "lodash";
import * as util from "/src/util";
import TextUtil from "/src/util/text_util.js";

var _win = window;
var prevNoneSelect = false;
export function enableSelectionEndEvent(
  _window = window,
  textDetectTime = 0.7,
  signal
) {
  _win = _window;
  textDetectTime = Number(textDetectTime) * 1000;
  const triggerSelectionEndWithDelay = debounce(() => {
    triggerSelectionEnd(getSelectionText());
  }, textDetectTime);
  signal?.addEventListener("abort", triggerSelectionEndWithDelay.cancel);

  function isNoneSelectElement(element) {
    try {
      var styles = getComputedStyle(element);
      var selectStyle = styles.getPropertyValue("user-select");
      return selectStyle == "none";
    } catch (error) {
      return false;
    }
  }

  // Listen selection change every 700 ms. It covers keyboard selection and selection from menu (select all option)
  _win.document.addEventListener(
    "selectionchange",
    triggerSelectionEndWithDelay,
    { signal }
  );

  // Trigger on mouse up immediately. Helps reduce 700 ms delay during mouse selection.
  _win.document.addEventListener(
    "mouseup",
    function (e) {
      var text =
        isNoneSelectElement(e.target) && prevNoneSelect
          ? ""
          : getSelectionText();

      triggerSelectionEnd(text);
    },
    { signal }
  );
  _win.document.addEventListener(
    "mousedown",
    function (e) {
      prevNoneSelect = isNoneSelectElement(e.target);
    },
    { signal }
  );
}

export const triggerSelectionEnd = (text) => {
  var evt = new CustomEvent("selectionEnd", {
    bubbles: true,
    cancelable: false,
  });
  evt.selectedText = text;
  document.dispatchEvent(evt);
};

export function getSelectionText() {
  if (util.isGoogleDoc()) {
    return getGoogleDocSelection();
  }
  return getWindowSelection();
}

export function getWindowSelection() {
  var sel = _win?.getSelection();
  var ranges = [];
  for (var i = 0; i < (sel?.rangeCount || 0); i++) {
    ranges.push(sel.getRangeAt(i));
  }
  var winText = sel?.toString();
  // ruby reading annotations (<rt>) get duplicated into getSelection().toString()
  // (e.g. NHK Easy News furigana). When the selection contains ruby, use the
  // furigana-filtered text instead of the raw toString so the reading isn't
  // spoken/translated twice (#120).
  if (winText && !ranges.some(hasRuby)) {
    return winText;
  }
  var selectText = TextUtil.filterWord(ranges.map(util.getRangeText).join(""));
  return selectText || winText;
}

function hasRuby(range) {
  var root = range.commonAncestorContainer;
  return !!(root.querySelector ? root : root.parentElement)?.querySelector(
    "ruby>rt"
  );
}

//google doc select ==========================
// https://github.com/Amaimersion/google-docs-utils/issues/10

function getGoogleDocSelection() {
  //get google doc text event iframe
  var iframe = $(".docs-texteventtarget-iframe").contents();
  var textBox = iframe.find("[contenteditable=true]");

  //request copy for hijack copy text element as select text from iframe
  var el = textBox.get(0);
  var evt = new CustomEvent("copy");
  el?.dispatchEvent(evt);

  //get select text
  var text = "";
  iframe.find("span").each(function () {
    text += $(this).text() + " ";
  });
  text = text.trim();
  return text;
}
