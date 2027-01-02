//handle translation
//it communicate with  contentScript.js(for translation and tts)
//listen context menu, uninstall, first install, extension update

import browser from "webextension-polyfill";
import TextUtil from "/src/util/text_util.js";

import TTS from "/src/tts";
import { translate } from "/src/translator/translateCaller.js";
import * as util from "/src/util";
import SettingUtil from "/src/util/setting_util.js";
import _util from "/src/util/lodash_util.js";

var setting;
var settingReady = null;
const SETTING_WAIT_LIMIT = 10000;
var recentTranslated = "";
var recentSource = "";
const DEFAULT_WORD_GROUP_ID = 1; // default saved-word group
const RECENT_KEY = "recentTranslation";
const SELECT_EXTEND_TIME = 10000; // ms; a longer re-selection within this replaces the previous one
const MAX_HISTORY = 10000;
var introSiteUrl =
  "https://github.com/ttop32/MouseTooltipTranslator/blob/main/doc/intro.md#how-to-use";
var recentRecord = {};
var ttsTabId = null; // tab that asked for the current read aloud

// MV3: every listener has to be registered synchronously, handlers waitSetting()
(function backgroundInit() {
  injectContentScriptForAllTab(); // check extension updated, then re inject content script
  addInstallUrl(introSiteUrl); // check first start and redirect to how to use url
  addUpdateUrl(); // on each update, open a "what's new" tab (changelog + donation)

  addMessageListener(); // listen message from content script for handle translate & tts
  addCopyRequestListener(); // listen copy / save context menus and shortcut key
  addTabSwitchEventListener(); // listen tab switch for kill tts
  addPdfFileTabListener(); //listen drag and drop pdf
  addFirefoxPdfRedirectListener(); //firefox: redirect web pdf to our viewer
  addSearchBarListener(); // listen url search bar for translate omnibox
  loadInitialData().catch((error) => console.log(error));
})();

function loadInitialData() {
  settingReady ??= Promise.all([getSetting(), restoreRecent()]).catch(
    (error) => {
      settingReady = null; // let the next request try again
      throw error;
    }
  );
  return settingReady;
}

async function waitSetting() {
  if (setting) {
    return settingReady;
  }
  var timer;
  var timeout = new Promise((resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("setting load timeout")),
      SETTING_WAIT_LIMIT
    );
  });
  await Promise.race([loadInitialData(), timeout]).finally(() =>
    clearTimeout(timer)
  );
}

//listen message from contents js and popup js =========================================================================================================
const messageHandlers = {
  async translate({ data }) {
    await waitSetting();
    return await translate(data, setting);
  },
  async tts({ data }, sender) {
    await waitSetting();
    ttsTabId = sender?.tab?.id ?? null;
    await TTS.playTtsQueue({ ...data, setting });
  },
  async stopTTS({ data }) {
    TTS.stopTTS(data?.timestamp, data?.force);
  },
  async pauseResumeTTS() {
    return await TTS.pauseResume();
  },
  async recordTooltipText({ data }) {
    await waitSetting();
    recordHistory(data);
    await updateContextMenus(data);
  },
  // in-page save key / Ctrl+Shift+1..5 -> force record into target group
  async saveTranslation({ data }) {
    await waitSetting();
    insertHistory("shortcutkey", data?.groupId);
  },
  // Chrome and Edge read images in the offscreen document, Firefox has none
  async prepareOcr() {
    if (!browser.offscreen) {
      return { isOffscreen: false };
    }
    await util.createOffscreen();
    // the document listens only once its module script ran, which can be after
    // createDocument resolved; a port opened before that is lost
    for (var i = 0; i < 50; i++) {
      var res = await browser.runtime.sendMessage({ type: "ocrPing" }).catch(() => null);
      if (res?.isReady) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { isOffscreen: true };
  },
  async requestBase64({ url }) {
    return { base64Url: await util.getBase64(url) };
  },
  async killAutoReaderTabs(request, sender) {
    await util.sendMessageToAllContentScripts(
      request,
      sender.tab?.id,
      request?.data?.includeCaller
    );
  },
  async resetSetting() {
    await waitSetting();
    await setting.reset();
    return { success: true };
  },
  async importSetting({ data }) {
    await waitSetting();
    return { success: await SettingUtil.importSetting(setting, data) };
  },
  async exportSetting() {
    await waitSetting();
    return { settingData: SettingUtil.exportSetting(setting) };
  },
  async captureVisibleTab(request, sender) {
    try {
      const windowId = sender?.tab?.windowId;
      const dataUrl = await browser.tabs.captureVisibleTab(windowId, {
        format: "png",
      });
      return { dataUrl };
    } catch (err) {
      console.log("captureVisibleTab error:", err);
      return { dataUrl: "" };
    }
  },
  async startRegionOcr(request, sender) {
    await browser.tabs.sendMessage(sender.tab.id, request, { frameId: 0 });
  },
  async getTabUrl(request, sender) {
    return sender.tab?.url || "";
  },
  async broadcastTab({ data }, sender) {
    if (sender.tab?.id != null) {
      browser.tabs.sendMessage(sender.tab.id, data).catch(() => {});
    }
  },
};

function addMessageListener() {
  browser.runtime.onMessage.addListener(function (
    request,
    sender,
    sendResponse
  ) {
    if (!Object.hasOwn(messageHandlers, request?.type)) {
      return false;
    }
    messageHandlers[request.type](request, sender)
      .then((response) => sendResponse(response ?? {}))
      .catch((error) => {
        console.log(error);
        sendResponse(request.type === "translate" ? undefined : {});
      });
    return true;
  });
}

//setting ============================================================

async function getSetting() {
  setting = await SettingUtil.loadSetting(onSettingChanged);
}

// react to live setting changes from the popup / Saved Words page
function onSettingChanged(changes) {
  // "Save to <group>" toggle flipped: rebuild the menus now (Copy stays,
  // group menus added/removed) instead of waiting for the next tooltip.
  if (changes["saveContextMenu"]) {
    updateContextMenus({ targetText: recentTranslated });
  }
}

// outlives the worker (stopped after ~30s idle); Firefox MV2 may lack storage.session
async function restoreRecent() {
  try {
    var recent = (await browser.storage.session?.get(RECENT_KEY))?.[RECENT_KEY];
    if (recent) {
      ({ recentRecord, recentTranslated, recentSource } = recent);
    }
  } catch (error) {
    console.log(error);
  }
}

async function saveRecent() {
  try {
    await browser.storage.session?.set({
      [RECENT_KEY]: { recentRecord, recentTranslated, recentSource },
    });
  } catch (error) {
    console.log(error);
  }
}

function recordHistory({
  sourceText,
  sourceLang,
  targetText,
  targetLang,
  dict,
  actionType,
}) {
  recentRecord = {
    sourceText,
    sourceLang,
    targetText,
    targetLang,
    dict,
    actionType,
    date: util.getDateNow(),
    translator: setting["translatorVendor"],
  };
  insertHistory(); // auto-record path (group decided by each group's key)
}

// which group auto-saves this action ("select"/"mouseover"); null = none.
// a group's key may be "select" / "mouseover" / "both" (exact wins over both)
function getAutoGroupId(action) {
  var groups = setting["wordGroups"] || [];
  var exact = groups.find((g) => g.key === action);
  if (exact) return exact.id;
  var both = groups.find((g) => g.key === "both");
  return both ? both.id : null;
}

function insertHistory(actionType, groupId) {
  var isExplicit = !!actionType; // manual save (Ctrl+Shift+N / right-click)
  var targetGroupId;
  if (isExplicit) {
    targetGroupId = groupId != null ? groupId : DEFAULT_WORD_GROUP_ID;
  } else {
    // auto-record: only when a group is configured to auto-save this action
    targetGroupId = getAutoGroupId(recentRecord.actionType);
    if (targetGroupId == null) {
      return;
    }
  }

  var newRecord = { ...recentRecord, groupId: targetGroupId };
  if (isExplicit) {
    newRecord.actionType = actionType;
  }
  if (!newRecord.sourceText) {
    return;
  }
  var historyList = setting["historyList"] || [];
  var prevRecord = historyList[0];
  var wordKey = _util.getWordKey(newRecord);
  var savedRecord = historyList.find(
    (record) => _util.getWordKey(record) === wordKey
  );

  // while a selection is being extended keep only the final one
  if (isExtendedSelection(newRecord, prevRecord)) {
    historyList = historyList.slice(1);
  }
  // a word saved again moves to the top and keeps its flashcard progress
  if (savedRecord) {
    historyList = historyList.filter((record) => record !== savedRecord);
    newRecord = { ...savedRecord, ...newRecord };
  }

  // save, remove when too many list
  setting["historyList"] = [newRecord, ...historyList].slice(0, MAX_HISTORY);
  setting.save();
  if (isExplicit) {
    util.sendMessageToCurrentTab({
      type: "wordSaved",
      text: newRecord.sourceText,
      isUpdated: Boolean(savedRecord),
    });
  }
}

function isExtendedSelection(newRecord, prevRecord) {
  return (
    newRecord.actionType == "select" &&
    prevRecord?.actionType == "select" &&
    prevRecord.groupId === newRecord.groupId &&
    new Date(newRecord.date) - new Date(prevRecord.date) < SELECT_EXTEND_TIME &&
    newRecord.sourceText.includes(prevRecord.sourceText)
  );
}

// ================= Copy / Save context menus

function addCopyRequestListener() {
  util.addCommandListener("copy-translated-text", requestCopyForTargetText); //command shortcut key handler for copy translated
  util.addCommandListener("copy-source-text", requestCopyForSourceText); //command shortcut key handler for copy source (#204, hotkey only)
  // single onClicked handler: "copy" + dynamic "save-group-<id>" menus
  browser.contextMenus.onClicked.addListener(async (info) => {
    if (info.menuItemId === "copy") {
      requestCopyForTargetText();
    } else if (String(info.menuItemId).startsWith("save-group-")) {
      var gid = parseInt(String(info.menuItemId).replace("save-group-", ""), 10);
      await waitSetting();
      insertHistory("shortcutkey", gid);
    }
  });
}

async function updateContextMenus({ targetText, sourceText }) {
  recentTranslated = targetText || "";
  recentSource = sourceText ?? recentSource;
  await saveRecent();
  await browser.contextMenus.removeAll();
  // "Copy" is the long-standing default and is always available. The Saved
  // Words page toggle only governs the per-group "Save to <group>" menus.
  browser.contextMenus.create({
    id: "copy",
    title: "Copy : " + TextUtil.truncate(recentTranslated, 20),
    contexts: ["all"],
    visible: true,
  });
  if (!setting["saveContextMenu"]) {
    return;
  }
  for (const group of setting["wordGroups"] || []) {
    browser.contextMenus.create({
      id: "save-group-" + group.id,
      title: "Save to " + group.name,
      contexts: ["all"],
      visible: true,
    });
  }
}

async function removeContextAll() {
  await browser.contextMenus.removeAll();
}

async function requestCopyForTargetText() {
  await waitSetting();
  requestCopyOnTab(recentTranslated);
}

async function requestCopyForSourceText() {
  await waitSetting();
  requestCopyOnTab(recentSource);
}

function requestCopyOnTab(text) {
  util.sendMessageToCurrentTab({ type: "CopyRequest", text });
}

// ================= contents script reinjection after upgrade or install
async function injectContentScriptForAllTab() {
  browser.runtime.onInstalled.addListener(async (details) => {
    // skip if development mode
    if (util.checkInDevMode()) {
      return;
    }

    // if extension is upgrade or new install, refresh all tab
    for (const cs of browser.runtime.getManifest().content_scripts) {
      for (const tab of await browser.tabs.query({ url: cs.matches })) {
        if (
          /^(chrome:\/\/|edge:\/\/|file:\/\/|https:\/\/chrome\.google\.com|https:\/\/chromewebstore\.google\.com|chrome-extension:\/\/).*/.test(
            tab.url
          )
        ) {
          continue;
        }

        try {
          //load css and js on opened tab
          // These are async; a plain try/catch can't catch their rejection, so
          // pages we can't inject into (e.g. Chrome's PDF main frame) surfaced
          // an "Uncaught (in promise) Cannot access contents of the page" — a
          // benign but noisy leak. Swallow the per-tab rejection explicitly.
          if (cs.css) {
            browser.scripting
              .insertCSS({
                target: { tabId: tab.id, allFrames: true },
                files: cs.css,
              })
              .catch((error) => console.log(error));
          }
          if (cs.js) {
            browser.scripting
              .executeScript({
                target: { tabId: tab.id, allFrames: true },
                files: cs.js,
              })
              .catch((error) => console.log(error));
          }
        } catch (error) {
          console.log(error);
        }
      }
    }
  });
}

function addInstallUrl(url) {
  browser.runtime.onInstalled.addListener(async (details) => {
    if (details.reason == "install") {
      browser.tabs.create({ url });
    }
  });
}

// on extension update, open the "what's new" page (changelog + donation ask).
// only every 10th patch release from 250 on (…250, …260) so it doesn't nag on
// every update; 240 and earlier are skipped.
function addUpdateUrl() {
  browser.runtime.onInstalled.addListener(async (details) => {
    if (details.reason != "update") {
      return;
    }
    var patch = parseInt(
      browser.runtime.getManifest().version.split(".").pop(),
      10
    );
    if (Number.isFinite(patch) && patch % 10 === 0 && patch >= 250) {
      browser.tabs.create({
        url: browser.runtime.getURL("popup.html?whatsnew=1"),
      });
    }
  });
}

//detect tab swtich ===================================
function addTabSwitchEventListener() {
  browser.tabs.onActivated.addListener(handleTabSwitch);
  browser.tabs.onRemoved.addListener((tabId) => {
    if (tabId === ttsTabId) {
      TTS.stopTTS();
    }
  });
  // fires for every tab and also for title / favicon changes
  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status != "loading") {
      return;
    }
    if (tabId === ttsTabId) {
      TTS.stopTTS();
    }
    if (tab?.active) {
      removeContextAll();
    }
  });
}

function handleTabSwitch() {
  TTS.stopTTS();
  removeContextAll();
}

// detect local pdf file and redirect to translated pdf=====================================================================
function addPdfFileTabListener() {
  browser.tabs.onUpdated.addListener(async function (tabId, changeInfo, tab) {
    // only run when loading and local pdf file
    if (
      changeInfo.status != "loading" ||
      !checkIsLocalPdfUrl(changeInfo?.url)
    ) {
      return;
    }
    await waitSetting().catch(() => {});
    if (setting?.detectPDF == "false") {
      return;
    }

    openPDFViewer(changeInfo?.url, tabId);
  });
}

async function openPDFViewer(url, tabId) {
  if (!checkIsLocalPdfUrl(url)) {
    return;
  }
  browser.tabs.update(tabId, {
    url: util.getPDFUrl(url),
  });
}

//url is end with .pdf, start with file://
function checkIsLocalPdfUrl(url) {
  return /^(file:\/\/).*(\.pdf)$/.test(url?.toLowerCase());
}

// Firefox only: its built-in pdf.js viewer is a privileged page we can't inject
// our tooltip/translation into (bugzilla 1454760, unfixed 7+ yrs). So intercept
// http(s) PDF navigations BEFORE the built-in viewer loads and redirect them to
// our own bundled viewer (a normal extension page where the content script
// runs). Chrome (MV3) can't use blocking webRequest and keeps the embed-swap
// path in contentScript.detectPDF instead.
// Limitation: Firefox webRequest can't intercept file:// requests, so local PDFs
// still open in the built-in viewer.
function addFirefoxPdfRedirectListener() {
  if (!util.isFirefox() || !browser.webRequest?.onBeforeRequest) {
    return;
  }
  browser.webRequest.onBeforeRequest.addListener(
    async function (details) {
      await waitSetting().catch(() => {});
      if (setting?.detectPDF === "false") {
        return {};
      }
      // never touch our own viewer (it loads the pdf via ?file=) -> no loop
      if (details.url.includes("/pdfjs/web/viewer.html")) {
        return {};
      }
      return { redirectUrl: util.getPDFUrl(details.url) };
    },
    { urls: ["*://*/*.pdf", "*://*/*.pdf?*"], types: ["main_frame"] },
    ["blocking"]
  );
}

//search bar================================================
function addSearchBarListener() {
  browser.omnibox.setDefaultSuggestion({
    description: "search with translator",
  });

  browser.omnibox.onInputEntered.addListener(async (text) => {
    await waitSetting();
    var translatedResult = await translate(
      {
        text,
        sourceLang: "auto",
        targetLang: setting["writingLanguage"],
        reverseLang: setting["translateTarget"],
      },
      setting
    );
    var text = translatedResult.isBroken ? text : translatedResult.targetText;
    //search with default search engine on current tab
    browser.search.query({ text });
  });
}
