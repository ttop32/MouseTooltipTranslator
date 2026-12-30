// import browser from "webextension-polyfill";
var browser;
try {
  browser = require("webextension-polyfill");
} catch (error) {}

// load setting from chrome storage
// automatic setting update class===============================

// settings sync (#134): storage.local always holds the full, authoritative data.
// When syncSetting is on we also MIRROR the small config keys to storage.sync so
// they follow the user across devices. These keys never go to sync — too large
// for the 8KB-per-item / 100KB-total sync quota, or per-device:
//   historyList (translation history), wordGroups (saved words), syncSetting itself,
//   historyRecordActions (consumed once by the local migration).
const SYNC_EXCLUDE = [
  "historyList",
  "wordGroups",
  "syncSetting",
  "lastSettingTab",
  "historyRecordActions",
  "syncPendingKeys",
];
const SYNC_ITEM_MAX = 7000; // bytes; skip any single key bigger than this (under 8KB)

// up to 10000 records: compared by reference, so assign a new array to change it
const LARGE_KEYS = ["historyList"];
const ECHO_TIME = 1000; // ms; own onChanged event may still arrive this long after a write

function toJson(value) {
  return JSON.stringify(value);
}

// plain copy; also strips Vue proxies, which Firefox storage refuses to clone
function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function getByteLength(text) {
  return new TextEncoder().encode(text).length;
}

export class Setting {
  constructor(defaultList = {}, callbackFn, migrateFn) {
    Object.defineProperty(this, "__meta", {
      enumerable: false,
      value: {
        __v_skip: true, // never made reactive by Vue
        defaultList,
        callbackFn,
        migrateFn,
        target: null, // reactive proxy that receives outside changes
        saved: {}, // key -> what storage.local holds (see getSavedMark)
        localWrites: {}, // key -> { count, events } of unfinished local writes
        lastWrites: {}, // key -> when the last local write finished
        syncWrites: {}, // key -> number of unfinished sync writes
      },
    });
  }

  static async loadSetting(defaultList = {}, callbackFn, migrateFn) {
    const o = new Setting(defaultList, callbackFn, migrateFn);
    await o.initialize();
    return o;
  }

  async initialize() {
    this.loadDefaultData();
    await this.loadStorageData();
    this.initSettingListener();
  }

  loadDefaultData() {
    this.loadData(clone(this.__meta.defaultList));
    this.markSaved(Object.keys(this));
  }

  loadData(data) {
    for (let [key, value] of Object.entries(data)) {
      if (value != null) {
        this[key] = value;
      }
    }
  }

  bindReactive(proxy) {
    this.__meta.target = proxy;
  }

  assign(key, value) {
    var target = this.__meta.target || this;
    if (value == null) {
      value = clone(this.__meta.defaultList[key]);
    }
    if (this.__overrides && key in this.__overrides) {
      this.__overrides[key] = value;
    }
    if (value == null) {
      delete target[key];
    } else {
      target[key] = value;
    }
  }

  async loadStorageData() {
    // fetch ALL stored keys (null), not just the default-schema keys. dynamic
    // per-language keys like ttsRate_<lang> / ttsVoice_<lang> aren't in the
    // schema, so a known-key fetch would silently drop them on restart (#338)
    var storage = await browser.storage.local.get(null);
    this.loadData(storage);
    var storedKeys = Object.keys(storage);
    this.markSaved(storedKeys);
    var isMigrated = this.__meta.migrateFn?.(storage);
    if (isMigrated) {
      this.loadData(storage);
    }

    // overlay synced config on top of local, so settings follow the user across
    // devices when sync is enabled on this device (#134). local stays the source
    // of truth for the large/excluded data.
    if (this.isSyncOn()) {
      try {
        this.loadData(await this.getSyncData());
      } catch (error) {
        console.log(error);
      }
    }

    if (isMigrated) {
      var removed = storedKeys.filter((key) => !(key in storage));
      removed.forEach((key) => delete this[key]);
      if (removed.length) {
        await browser.storage.local.remove(removed);
      }
      this.save();
    }
  }

  initSettingListener() {
    browser.storage.onChanged.addListener((changes, namespace) => {
      if (namespace === "local") {
        this.handleLocalChange(changes);
      } else if (namespace === "sync") {
        this.handleSyncChange(changes);
      }
    });
  }

  handleLocalChange(changes) {
    var uncertain = [];
    for (var key in changes) {
      var write = this.__meta.localWrites[key];
      if (write) {
        write.events++;
        continue;
      }
      // an edit that is about to be saved
      if (key in this.__meta.saved && this.isChanged(key)) {
        continue;
      }
      if (Date.now() - this.__meta.lastWrites[key] < ECHO_TIME) {
        if (toJson(changes[key].newValue) !== toJson(this.getPersistValue(key))) {
          uncertain.push(key);
        }
        continue;
      }
      this.assign(key, changes[key].newValue);
      this.markSaved([key]);
    }
    this.runSettingCallback(changes);
    if (uncertain.length) {
      this.reloadKeys(uncertain);
    }
  }

  handleSyncChange(changes) {
    if (!this.isSyncOn()) {
      return;
    }
    var incoming = {};
    for (var key in changes) {
      if (
        SYNC_EXCLUDE.includes(key) ||
        changes[key].newValue == null ||
        this.__meta.syncWrites[key] ||
        this.syncPendingKeys?.includes(key)
      ) {
        continue;
      }
      incoming[key] = changes[key].newValue;
    }
    this.__meta.migrateFn?.(incoming);

    var applied = {};
    for (var key in incoming) {
      if (toJson(incoming[key]) === toJson(this.getPersistValue(key))) {
        continue;
      }
      this.assign(key, incoming[key]);
      this.markSaved([key]); // stored in sync; the next load overlays it again
      applied[key] = { newValue: incoming[key] };
    }
    if (Object.keys(applied).length) {
      this.runSettingCallback(applied);
    }
  }

  runSettingCallback(changes) {
    var keys = Object.keys(changes).filter(
      (item) => !this.ignoreCallbackOptionList?.includes(item)
    );
    if (keys.length == 0) {
      return;
    }

    this.__meta.callbackFn?.(changes);
  }

  // only changed keys, so one context never overwrites what another one stored
  save() {
    var keys = this.getChangedKeys();
    if (!keys.length) {
      return Promise.resolve();
    }
    var isSyncToggled = keys.includes("syncSetting");
    var isSyncEnabled = isSyncToggled && this.isSyncOn();
    if (isSyncToggled && !isSyncEnabled) {
      // values that came from sync may not be in storage.local yet
      keys = Object.keys(this).filter(
        (key) => !LARGE_KEYS.includes(key) || this.isChanged(key)
      );
    }
    var data = {};
    for (var key of keys) {
      data[key] = clone(this.getPersistValue(key));
    }

    // separate write: a full quota here must not take the other settings down
    var largeKeys = keys.filter((key) => LARGE_KEYS.includes(key));
    var smallKeys = keys.filter((key) => !LARGE_KEYS.includes(key));
    var writes = [largeKeys, smallKeys]
      .filter((list) => list.length)
      .map((list) => this.writeLocal(list, data));

    if (isSyncEnabled) {
      writes.push(this.startSync());
    } else if (this.isSyncOn()) {
      writes.push(this.pushSync(smallKeys));
    }
    return Promise.all(writes);
  }

  async writeLocal(keys, data) {
    var { localWrites, lastWrites, saved } = this.__meta;
    this.markSaved(keys);
    var part = {};
    for (var key of keys) {
      part[key] = data[key];
      localWrites[key] ??= { count: 0, events: 0, total: 0 };
      localWrites[key].count++;
      localWrites[key].total++;
    }
    var isFailed = false;
    try {
      await browser.storage.local.set(part);
    } catch (error) {
      isFailed = true;
      console.log(error);
    }
    var overtaken = [];
    for (var key of keys) {
      var write = localWrites[key];
      write.count--;
      if (isFailed) {
        write.total--;
        write.isFailed = true;
      }
      if (write.count > 0) {
        continue;
      }
      delete localWrites[key];
      lastWrites[key] = Date.now();
      if (write.isFailed) {
        delete saved[key]; // still unsaved: retry on the next save
      } else if (write.events > write.total) {
        overtaken.push(key);
      }
    }
    if (overtaken.length) {
      await this.reloadKeys(overtaken);
    }
  }

  // another context wrote the same keys meanwhile: take what ended up in storage
  async reloadKeys(keys) {
    try {
      var stored = await browser.storage.local.get(keys);
      var changes = {};
      for (var key of keys) {
        if (this.__meta.localWrites[key] || this.isChanged(key)) {
          continue;
        }
        this.assign(key, stored[key]);
        this.markSaved([key]);
        changes[key] = { newValue: stored[key] };
      }
      this.runSettingCallback(changes);
    } catch (error) {
      console.log(error);
    }
  }

  getSavedMark(key) {
    var value = this.getPersistValue(key);
    return LARGE_KEYS.includes(key) ? value : toJson(value);
  }

  markSaved(keys) {
    for (var key of keys) {
      this.__meta.saved[key] = this.getSavedMark(key);
    }
  }

  isChanged(key) {
    return this.__meta.saved[key] !== this.getSavedMark(key);
  }

  getChangedKeys() {
    return Object.keys(this).filter((key) => this.isChanged(key));
  }

  // the value to persist: a runtime-only override (#262) is swapped for its real
  // (global) value, so an in-page per-site setting is never written to storage
  getPersistValue(key) {
    return this.__overrides && key in this.__overrides
      ? this.__overrides[key]
      : this[key];
  }

  getPersistData() {
    var data = {};
    for (var key of Object.keys(this)) {
      data[key] = this.getPersistValue(key);
    }
    return data;
  }

  // Apply a runtime-only override: reads of `setting[key]` see `value`, but
  // save()/sync persist `globalValue` instead. Used for the per-site translate
  // target (#262) so an in-page override never leaks into the saved global.
  setLocalOverride(key, value, globalValue) {
    if (!this.__overrides) {
      Object.defineProperty(this, "__overrides", {
        value: {},
        enumerable: false, // keep it out of Object.keys / storage serialization
        writable: true,
        configurable: true,
      });
    }
    if (value === globalValue) {
      delete this.__overrides[key]; // no real override — persist normally
    } else {
      this.__overrides[key] = globalValue;
    }
    this[key] = value;
  }

  // sync (#134) ===============================================================

  isSyncOn() {
    return this.syncSetting === "true" && Boolean(browser?.storage?.sync);
  }

  async getSyncData() {
    var syncData = await browser.storage.sync.get(null);
    // pending keys failed to upload, so the local value is the newer one
    for (var key of SYNC_EXCLUDE.concat(this.syncPendingKeys || [])) {
      delete syncData[key];
    }
    this.__meta.migrateFn?.(syncData);
    return syncData;
  }

  // what other devices already stored wins; only the first device uploads all
  async startSync() {
    try {
      var syncData = await this.getSyncData();
    } catch (error) {
      console.log(error);
      return;
    }
    if (!Object.keys(syncData).length) {
      return this.pushSync(Object.keys(this));
    }
    var changes = {};
    for (var key in syncData) {
      if (toJson(syncData[key]) === toJson(this.getPersistValue(key))) {
        continue;
      }
      changes[key] = { newValue: syncData[key] };
      this.assign(key, syncData[key]);
    }
    var saving = this.save();
    this.runSettingCallback(changes);
    return saving;
  }

  async pushSync(keys) {
    var pending = this.syncPendingKeys || [];
    keys = [...new Set([...keys, ...pending])].filter(
      (key) => !SYNC_EXCLUDE.includes(key) && this[key] !== undefined
    );
    if (!keys.length) {
      return;
    }
    var { syncWrites } = this.__meta;
    var data = this.getSyncSubset(keys);
    // too big to sync: drop the outdated smaller copy, it would win on next load
    var oversized = keys.filter((key) => !(key in data));
    keys.forEach((key) => (syncWrites[key] = (syncWrites[key] || 0) + 1));
    var isFailed = false;
    try {
      if (Object.keys(data).length) {
        await browser.storage.sync.set(data);
      }
      if (oversized.length) {
        await browser.storage.sync.remove(oversized);
      }
    } catch (error) {
      isFailed = true; // quota, write rate limit or sync unavailable
      console.log(error);
    }
    keys.forEach((key) => {
      if (--syncWrites[key] <= 0) delete syncWrites[key];
    });
    var rest = (this.syncPendingKeys || []).filter((key) => !keys.includes(key));
    var nextPending = isFailed ? [...rest, ...keys] : rest;
    if (toJson(nextPending) !== toJson(this.syncPendingKeys || [])) {
      this.assign("syncPendingKeys", nextPending);
      await this.writeLocal(["syncPendingKeys"], {
        syncPendingKeys: nextPending,
      });
    }
  }

  // small config keys safe to put in storage.sync (excludes large/per-device data
  // and any single key that would bust the per-item quota). (#134)
  getSyncSubset(keys) {
    var data = {};
    for (var key of keys) {
      var value = this.getPersistValue(key);
      if (getByteLength(key + toJson(value)) <= SYNC_ITEM_MAX) {
        data[key] = clone(value);
      }
    }
    return data;
  }

  async reset() {
    await browser.storage.local.clear();
    var changes = {};
    for (var key of Object.keys(this)) {
      this.assign(key, undefined);
      this.markSaved([key]);
      changes[key] = {};
    }
    this.runSettingCallback(changes);
  }
}
