import delay from "delay";
import $ from "jquery";

import * as util from "/src/util";
import * as dom_util from "/src/util/dom";
import SettingUtil from "/src/util/setting_util.js";

// <link rel="stylesheet" href="../../tippy.css" />
// <script src="../../contentScript.js"></script>
// <script src="../../pdfInject.js"></script>
// <script type="module" src="../../doq/doq.js"></script>
// validateFileURL(file);
var waitCount=[1000,5000,10000,15000,20000,30000,60000]; //ms

blockForeignEmbedder();
setPdfViewerLocale();
initPdf();

// any page can embed this viewer, and the file would be loaded with the user's
// cookies. Our own frame always sits in the page of the file itself. This runs
// before viewer.mjs, which opens nothing when the file is empty.
function blockForeignEmbedder() {
  var embedder = window.location.ancestorOrigins?.[0];
  if (embedder && embedder !== getFileOrigin()) {
    history.replaceState("", "", "?file=");
  }
}

function getFileOrigin() {
  try {
    var { protocol, origin } = new URL(getFileParam());
    return protocol === "file:" ? "file://" : origin;
  } catch (error) {
    return "";
  }
}

// Localize the PDF.js viewer toolbar to the chosen UI language (#153). The
// content script runs at document_start, so the webviewerloaded listener is
// registered before viewer.mjs fires it; setting localeProperties then makes
// PDF.js load that locale's viewer.ftl (falls back to navigator.language when
// "auto" or when the locale isn't bundled).
// extension locale code -> PDF.js locale. Most match after "_"->"-", and PDF.js
// negotiates language ranges (so "es"/"hi"/... resolve to a region variant);
// only a few differ by code. (am/sw/ml have no PDF.js locale -> English.)
var PDF_LOCALE = { fil: "tl", no: "nb-NO" };

async function setPdfViewerLocale() {
  var lang = null;
  var apply = () => {
    if (!lang || lang === "auto") return;
    try {
      window.PDFViewerApplicationOptions?.set("localeProperties", {
        lang: PDF_LOCALE[lang] || lang.replace(/_/g, "-"),
      });
    } catch (e) {
      console.log(e);
    }
  };
  document.addEventListener("webviewerloaded", apply);
  try {
    var setting = await SettingUtil.loadSetting();
    lang = setting["uiLanguage"];
    apply(); // in case webviewerloaded already fired before the setting loaded
  } catch (e) {
    console.log(e);
  }
}

async function initPdf() {
  checkPdfError();
  await dom_util.waitJquery(); //wait jquery load
  checkLocalFileUrl(); // warn no permission if file url
  checkLocalFileType();
  addCustomKeystroke();
  addCopyUrlButton(); // one-click copy of the original web PDF url (#28)

  //make line break for spaced text
  addCallbackForPdfTextLoad(addSpaceBetweenPdfText);
  for (const wait of waitCount) {
    await delay(wait);
    addSpaceBetweenPdfText();
  }
  // initButton();
}

//if current url is local file and no file permission
//alert user need permmsion
async function checkLocalFileUrl() {
  const url = getFileParam();

  if (/^file:\/\//.test(url)) {
    //check current url is file url
    var isAllowedAccess = await util.hasFilePermission();

    //check file url permmision
    if (isAllowedAccess == false) {
      alert(`
    ------------------------------------------------------------------
    Mouse tooltip translator require permission for local pdf file.
    User need to turn on 'Allow access to file URLs' from setting.
    This page will be redirected to setting page after confirm.
    -------------------------------------------------------------------`);
      util.openSettingPage();
    }
  }
}
function getFileParam() {
  const urlParams = new URLSearchParams(window.location.search);
  const fileParam = urlParams.get("file");
  return fileParam;
}

function addCallbackForPdfTextLoad(callback) {
  var listen = () =>
    window.PDFViewerApplication.initializedPromise.then(() =>
      window.PDFViewerApplication.eventBus.on("textlayerrendered", () => callback())
    );
  // the viewer may already be up, because this runs after waiting for jquery
  if (window.PDFViewerApplication?.initializedPromise) {
    listen();
  } else {
    document.addEventListener("webviewerloaded", listen);
  }
}

function checkPdfError() {
  document.addEventListener("webviewerloaded", function () {
    PDFViewerApplication.initializedPromise.then(function () {
      PDFViewerApplication.eventBus.on("documenterror", function (event) {
        util.postFrame({ type: "pdfErrorLoadDocument" });
      });
    });
  });
}

function waitUntilPdfLoad() {
  return new Promise((resolve, reject) => {
    addCallbackForPdfTextLoad(resolve);
  });
}


// change space system for tooltip
// pages are rendered as they are scrolled to; a <br> marks one not handled yet
function addSpaceBetweenPdfText() {
  $(".page .textLayer:has(br)").each(function (index, textLayer) {
    $(textLayer).find("br").remove();
    insertLineBreak(textLayer);
  });
}

function insertLineBreak(textLayer) {
  var prevY;
  var prevLine;
  var newLineScale = 1.3;  // if line gap more than 1.3 times font size, add new line
  var spaceScale = 1.0;  // if line gap more than 1.0 times font size, add space

  // add new line for split text
  //only select leaf element, not item has child
  $(textLayer).find("span:not(:has(*))").each(function (index, line) {
    //skip empty line
    if (line?.textContent?.trim() == "") {
      return;
    }

    try {
      var lineY = parseFloat(line.getBoundingClientRect().top);
      var lineFontSize = parseFloat(window.getComputedStyle(line).fontSize);

      //if prev item is too far pos, add new line to prev item
      //if not too far add space
      //skip if already has space
      if (prevLine && !/[\n ]$/.test(prevLine.textContent)) {
        if (
          prevY < lineY - lineFontSize * newLineScale ||
          lineY + lineFontSize * newLineScale < prevY
        ) {
          prevLine.textContent += "\n";
        } else if (
          prevY < lineY - lineFontSize * spaceScale ||
          lineY + lineFontSize * spaceScale < prevY
        ) {
          prevLine.textContent += " ";
        }
      }
      prevY = lineY;
      prevLine = line;
    } catch (error) {
      console.log(error);
    }
  });  
}


// Add a "Copy PDF URL" entry to the viewer's Tools menu. A web PDF opened
// through our viewer keeps its original address (encoded) in the ?file=
// param; this copies it back in one click instead of forcing users to
// hand-decode the address bar (#28). getFileParam() already returns the
// decoded url (URLSearchParams decodes once), so don't decode again.
function addCopyUrlButton() {
  var url = getFileParam() || "";
  // only web PDFs have a shareable original url (skip local files / blobs)
  if (!/^https?:\/\//i.test(url)) {
    return;
  }
  var container = document.getElementById("secondaryToolbarButtonContainer");
  if (!container || document.getElementById("mttCopyPdfUrl")) {
    return;
  }
  var defaultLabel = "Copy PDF URL";
  var button = $("<button />", {
    id: "mttCopyPdfUrl",
    class: "toolbarButton labeled",
    type: "button",
    title: defaultLabel,
    html: `<span>${defaultLabel}</span>`,
    on: {
      click: async function () {
        var span = $(this).find("span");
        try {
          await navigator.clipboard.writeText(url);
          span.text("Copied!");
        } catch (e) {
          console.log(e);
          span.text("Copy failed");
        }
        setTimeout(() => span.text(defaultLabel), 1200);
      },
    },
  });
  // sit right under "Open File" at the top of the Tools menu
  $(container).prepend(button);
}

function addCustomKeystroke() {
  document.addEventListener("keydown", function onPress(evt) {
    //skip if text input running
    if (dom_util.getFocusedWritingBox()) {
      return;
    }
    if (evt.altKey || evt.ctrlKey || evt.metaKey || evt.shiftKey) {
      return;
    }
    switch (evt.code) {
      case "KeyT":
        document.getElementById("editorFreeText")?.click();
        break;
      case "KeyD":
        document.getElementById("editorInk")?.click();
        break;
    }
  });
}

//working on ====================================================================

function checkLocalFileType() {
  var url = getFileParam();
  if (isFileUrl(url) && !isPdfFileName(url)) {
    redirect("/pdfjs/web/viewer.html?file=");
  }
}

function isFileUrl(url) {
  return /^file:\/\//i.test(url);
}
function isPdfFileName(url) {
  return /\.pdf([?#]|$)/i.test(url);
}

// var isIframe = util.inIframe();
// host and file same
// no same host
// check iframe
//dynamic url
//check file end with pdf

function changeUrlParam() {
  var baseUrl = window.location.origin + window.location.pathname;
  var fileParam = window.location.search.slice(6); //slice "?page="

  //url is decoded, redirect with encoded url to read correctly in pdf viewer
  if (decodeURIComponent(fileParam) == fileParam) {
    redirect(baseUrl);
  }

  //change to decoded url for ease of url copy
  // changeUrlWithoutRedirect(decodeURIComponent(fileParam));
}

function redirect(url) {
  window.location.replace(url);
}
function changeUrlWithoutRedirect(fileParam) {
  history.replaceState("", "", "/pdfjs/web/viewer.html?file=" + fileParam);
}

function initButton() {
  var dd = `
  <button id="viewReader" class="toolbarButton" title="Reader Mode options" aria-expanded="false" aria-controls="readerToolbar" tabindex="29">
    <span>Reader Mode</span>
  </button>
  `;

  var button = $("<button />", {
    id: "toolbarAddon",
    class: "toolbarButton",
    title: "Reader Mode options1",
    on: {
      click: function () {
        // alert("ssss");

        DownloadFromUrl(location.href, "pdf");
      },
    },
  });

  $("#toolbarViewerRight").prepend(button);

  PDFViewerApplication.pdfDocument.getData;
  // this._ensureDownloadComplete();
  // const data = await this.pdfDocument.getData();
  // const blob = new Blob([data], {
  //   type: "application/pdf"
  // });
  // await this.downloadManager.download(blob, url, filename, options);
}

async function DownloadFromUrl(url, mime, fileName) {
  fileName = "Mouse_Tooltip_Translator_History.pdf";

  var data = await PDFViewerApplication.pdfDocument.getData();
  var blob = new Blob([data], {
    type: "application/pdf",
  });
  var file = window.URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = file;
  link.download = fileName;
  link.click();

  // await this.downloadManager.download(blob, url, fileName, options);

  // var url = window.location.href;
  // var blob = await fetch(url).then((r) => r.blob());
  // var url = URL.createObjectURL(blob);
}
