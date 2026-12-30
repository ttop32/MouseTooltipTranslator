// translate the text of the focused writing box and write the result back
import $ from "jquery";
import delay from "delay";
import { getSelectionText } from "/src/event/selection";
import * as util from "/src/util";
import * as dom_util from "/src/util/dom";
import * as i18n from "/src/util/i18n.js";
import { showNotice, hideNotice } from "/src/event/notice.js";

var isTranslatingWriting = false; // re-entrancy guard for the writing-translate hotkey (#75)

export async function translateWriting(setting) {
  //check current focus is write box and hot key pressed
  // if is google doc do not check writing box
  if (!dom_util.getFocusedWritingBox() && !util.isGoogleDoc()) {
    return;
  }
  // ignore re-entrant presses: the flow is async (IME finish + translate +
  // execCommand insert), so a second tap mid-run raced the selection/insert and
  // duplicated or dropped the result, making users tap several times (#75).
  if (isTranslatingWriting) {
    return;
  }
  isTranslatingWriting = true;
  var writingBox = util.getActiveElement();
  // the whole text stays selected while waiting, so typing would erase it
  var guard = hasSelectedText() ? null : guardSelectedText();
  var noticeTimer;
  var failReason;
  try {
    // get writing text
    var writingText = await getWritingText();
    if (!writingText || guard?.isCanceled) {
      return;
    }
    noticeTimer = setTimeout(
      () => showNotice(i18n.getMessage("Translating") || "Translating"),
      300
    );
    // translate
    var { targetText, isBroken } = await util.requestTranslate(
      writingText,
      "auto",
      setting["writingLanguage"],
      setting["translateTarget"]
    );
    //skip no translation or is too late to respond
    if (guard?.isCanceled || !isStillWriting(writingBox)) {
      return;
    }
    if (isBroken) {
      failReason = targetText;
      return;
    }
    guard?.release();
    guard = null;
    await insertText(targetText);
  } finally {
    clearTimeout(noticeTimer);
    hideNotice();
    if (failReason) {
      showNotice(failReason, 5000);
    }
    if (guard) {
      guard.release();
      collapseSelection();
    }
    isTranslatingWriting = false;
  }
}

// the user may have moved to another box, or clicked the selection away
function isStillWriting(writingBox) {
  return (
    util.isGoogleDoc() ||
    ((util.getActiveElement() == writingBox || !writingBox?.isConnected) &&
      hasSelection())
  );
}

async function getWritingText() {
  // get current selected text,
  if (hasSelectedText()) {
    return getSelectionText();
  }
  // if no select, select all to get all
  document.execCommand("selectAll", false, null);
  var text = getSelectionText();
  await makeNonEnglishTypingFinish();
  return text;
}

function hasSelectedText() {
  return hasSelection() && Boolean(getSelectionText()?.trim());
}

// deselect right before the first typed key and give up the translation
function guardSelectedText() {
  var guard = {
    isCanceled: false,
    release: () => window.removeEventListener("keydown", onKeydown, true),
  };
  function onKeydown(e) {
    var isShortcut = (e.ctrlKey || e.metaKey) && !e.altKey;
    var isTyping = isShortcut
      ? /^Key[VXZ]$/.test(e.code)
      : e.key?.length == 1 ||
        /^(Enter|Backspace|Delete|Process|Dead|Unidentified)$/.test(e.key);
    if (isTyping && !e.repeat) {
      guard.isCanceled = true;
      guard.release();
      hideNotice();
      collapseSelection();
    }
  }
  window.addEventListener("keydown", onKeydown, true);
  return guard;
}

function collapseSelection() {
  var ele = util.getActiveElement();
  if (/^(INPUT|TEXTAREA)$/.test(ele?.tagName)) {
    ele.selectionStart = ele.selectionEnd;
  } else if (window.getSelection().rangeCount) {
    window.getSelection().collapseToEnd();
  }
}

function hasSelection() {
  return window.getSelection().type != "Caret";
}

async function makeNonEnglishTypingFinish() {
  // IME fix
  //refocus input text to prevent prev remain typing
  await delay(10);
  var ele = util.getActiveElement();
  window.getSelection().removeAllRanges();
  ele?.blur();
  await delay(10);
  ele?.focus();
  await delay(50);
  document.execCommand("selectAll", false, null);
  await delay(50);
}

async function insertText(text) {
  var writingBox = dom_util.getFocusedWritingBox();

  if (!text) {
    return;
  } else if (util.isGoogleDoc()) {
    pasteTextGoogleDoc(text);
  } else if ($(writingBox).is("[spellcheck='true']")) {
    //for discord twitch
    await pasteTextInputBox(text);
    await pasteTextExecCommand(text, false);
  } else {
    //for bard , butterflies.ai
    await pasteTextExecCommand(text);
    await pasteTextInputBox(text, false);
  }
}

async function pasteTextExecCommand(text, firstTry = true) {
  if (!hasSelection() && !firstTry) {
    return;
  }
  // a selection over <p> has two line breaks per paragraph, and each one
  // inserted would become a paragraph of its own
  if (dom_util.getFocusedWritingBox()?.querySelector("p")) {
    text = text.replace(/\n\n/g, "\n");
  }
  document.execCommand("insertText", false, text);
  await delay(300);
}

async function pasteTextInputBox(text, firstTry = true) {
  if (!hasSelection() && !firstTry) {
    return;
  }
  var ele = util.getActiveElement();
  pasteText(ele, text);
  await delay(300);
}

function pasteTextGoogleDoc(text) {
  // https://github.com/matthewsot/docs-plus
  var el = document.getElementsByClassName("docs-texteventtarget-iframe")?.[0];
  el = el.contentDocument.querySelector("[contenteditable=true]");
  pasteText(el, text);
}

function pasteText(ele, text) {
  var clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  var paste = new ClipboardEvent("paste", {
    clipboardData,
    data: text,
    dataType: "text/plain",
    bubbles: true,
    cancelable: true,
  });
  paste.docs_plus_ = true;
  ele.dispatchEvent(paste);
  clipboardData.clearData();
}
