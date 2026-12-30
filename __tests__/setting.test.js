const copy = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

// storage shared by several contexts (background, popup, other devices)
function createArea(namespace, initial = {}) {
  const area = {
    data: copy(initial),
    writes: [],
    listeners: [],
    failKey: null, // reject a set() that contains this key
    eventDelay: 1,
    setDelay: 0,
    emit(changes) {
      if (!Object.keys(changes).length) return;
      setTimeout(
        () => area.listeners.forEach((fn) => fn(copy(changes), namespace)),
        area.eventDelay
      );
    },
    async get(keys) {
      if (keys == null) return copy(area.data);
      const list = [].concat(keys).filter((key) => key in area.data);
      return Object.fromEntries(list.map((key) => [key, copy(area.data[key])]));
    },
    async set(items) {
      items = copy(items);
      if (area.failKey in items) throw new Error("QUOTA_BYTES exceeded");
      area.writes.push(items);
      const changes = {};
      for (const key in items) {
        if (JSON.stringify(area.data[key]) !== JSON.stringify(items[key])) {
          changes[key] = { oldValue: area.data[key], newValue: items[key] };
        }
        area.data[key] = items[key];
      }
      area.emit(changes);
      await tick(area.setDelay);
    },
    async remove(keys) {
      const changes = {};
      for (const key of [].concat(keys)) {
        if (key in area.data) changes[key] = { oldValue: area.data[key] };
        delete area.data[key];
      }
      area.emit(changes);
    },
    async clear() {
      await area.remove(Object.keys(area.data));
    },
  };
  return area;
}

let mockBrowser;
jest.mock("webextension-polyfill", () => ({
  runtime: { id: "test" },
  get storage() {
    return mockBrowser.storage;
  },
}));

const { Setting } = require("/src/util/setting.js");
const SettingUtil = require("/src/util/setting_util.js").default;
const {
  defaultData,
  migrateSettingData,
  settingDict,
} = require("/src/util/setting_default.js");

function useDevice(local, sync = createArea("sync")) {
  mockBrowser = {
    storage: {
      local,
      sync,
      onChanged: {
        addListener: (fn) => {
          local.listeners.push(fn);
          sync.listeners.push(fn);
        },
      },
    },
  };
}

// browser is resolved lazily, so point it at the device before every step
async function open(local, sync, callback) {
  useDevice(local, sync);
  return SettingUtil.loadSetting(callback);
}

beforeAll(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
});

describe("save", () => {
  test("writes only the changed keys", async () => {
    const local = createArea("local");
    const setting = await open(local);
    setting.tooltipFontSize = "20";
    await setting.save();
    expect(local.writes).toEqual([{ tooltipFontSize: "20" }]);
    await setting.save();
    expect(local.writes.length).toBe(1);
  });

  test("notices objects and lists changed in place", async () => {
    const local = createArea("local");
    const setting = await open(local);
    setting.langPriority["ko"] = 5;
    setting.websiteExcludeList.push("a.com");
    await setting.save();
    expect(local.data.langPriority.ko).toBe(5);
    expect(local.data.websiteExcludeList).toContain("a.com");
  });

  test("a stale context does not overwrite keys it did not touch", async () => {
    const local = createArea("local");
    const background = await open(local);
    const popup = await open(local);
    background.historyList = [{ sourceText: "new" }];
    background.save();
    popup.tooltipFontSize = "20";
    popup.save();
    await tick();
    expect(local.data.historyList).toEqual([{ sourceText: "new" }]);
    expect(popup.historyList).toEqual([{ sourceText: "new" }]);
    expect(background.tooltipFontSize).toBe("20");
  });

  test("10000 records do not make saving another key slow", async () => {
    const historyList = Array.from({ length: 10000 }, (_, i) => ({
      sourceText: "source text " + i,
      targetText: "가".repeat(450),
    }));
    const setting = await open(createArea("local", { historyList }));
    const spy = jest.spyOn(JSON, "stringify");
    setting.tooltipFontSize = "20";
    setting.getChangedKeys();
    const isListSerialized = spy.mock.calls.some(
      ([value]) => value === setting.historyList
    );
    spy.mockRestore();
    expect(isListSerialized).toBe(false);
  });

  test("own late events never roll memory back", async () => {
    for (const [eventDelay, setDelay] of [[15, 0], [1, 15], [15, 15]]) {
      const local = createArea("local");
      Object.assign(local, { eventDelay, setDelay });
      const setting = await open(local);
      for (let i = 0; i < 30; i++) {
        setting.historyList = [{ sourceText: "w" + i }, ...setting.historyList];
        setting.save();
        await tick(3);
      }
      await tick(100);
      expect(setting.historyList.length).toBe(30);
      expect(local.data.historyList.length).toBe(30);
    }
  });

  test("contexts writing the same key at once end up equal", async () => {
    const local = createArea("local");
    local.setDelay = 10;
    const a = await open(local);
    const b = await open(local);
    a.tooltipFontSize = "20";
    b.tooltipFontSize = "30";
    a.save();
    b.save();
    await tick(80);
    expect(a.tooltipFontSize).toBe(local.data.tooltipFontSize);
    expect(b.tooltipFontSize).toBe(local.data.tooltipFontSize);
  });

  test("a failing history write keeps the other settings and is retried", async () => {
    const local = createArea("local");
    const setting = await open(local);
    local.failKey = "historyList";
    setting.historyList = [{ sourceText: "a" }];
    setting.tooltipFontSize = "20";
    await setting.save();
    expect(local.data.tooltipFontSize).toBe("20");
    expect(local.data.historyList).toBeUndefined();

    local.failKey = null;
    await setting.save();
    expect(local.data.historyList).toEqual([{ sourceText: "a" }]);
  });

  test("a per-site override is not stored and follows global changes", async () => {
    const local = createArea("local");
    const page = await open(local);
    const popup = await open(local);
    const globalLang = page.translateTarget;
    page.setLocalOverride("translateTarget", "ja", globalLang);
    page.tooltipFontSize = "20";
    await page.save();
    expect(local.data.translateTarget).toBeUndefined();

    popup.translateTarget = "fr";
    await popup.save();
    await tick();
    expect(page.translateTarget).toBe("fr");
    page.setLocalOverride("translateTarget", "ja", "fr");
    await page.save();
    expect(local.data.translateTarget).toBe("fr");
  });

  test("outside changes go through the bound proxy", async () => {
    const local = createArea("local");
    const page = await open(local);
    const other = await open(local);
    const seen = [];
    page.bindReactive(
      new Proxy(page, {
        set(target, key, value) {
          seen.push(key);
          target[key] = value;
          return true;
        },
      })
    );
    other.tooltipFontSize = "20";
    await other.save();
    await tick();
    expect(seen).toEqual(["tooltipFontSize"]);
  });

  test("every instance keeps its own callback", async () => {
    const local = createArea("local");
    const first = jest.fn();
    await open(local, undefined, first);
    const second = await open(local);
    second.saveContextMenu = true;
    await second.save();
    await tick();
    expect(first).toHaveBeenCalled();
    expect(first.mock.calls[0][0]).toHaveProperty("saveContextMenu");
  });

  test("per-language voice keys survive a restart", async () => {
    const local = createArea("local");
    const setting = await open(local);
    setting.ttsRate_ko = "1.5";
    await setting.save();
    expect((await open(local)).ttsRate_ko).toBe("1.5");
  });
});

describe("reset / import / export", () => {
  test("reset clears storage and every open context", async () => {
    const local = createArea("local");
    const background = await open(local);
    const page = await open(local);
    background.historyList = [{ sourceText: "old1" }];
    background.websiteExcludeList.push("a.com");
    background.ttsRate_ko = "2.0";
    await background.save();
    await tick();
    await background.reset();
    await tick();
    expect(local.data).toEqual({});
    for (const setting of [background, page, await open(local)]) {
      expect(setting.historyList).toEqual([]);
      expect(setting.websiteExcludeList).toEqual(defaultData.websiteExcludeList);
      expect(setting.ttsRate_ko).toBeUndefined();
    }
    expect(defaultData.historyList).toEqual([]);
    expect(defaultData.websiteExcludeList).not.toContain("a.com");
    await background.save();
    expect(local.data).toEqual({});
  });

  test("round trips a backup", async () => {
    const setting = await open(createArea("local"));
    setting.historyList = [{ sourceText: "a" }];
    setting.ttsVoice_ko = "BingTTS_ko-KR-SunHiNeural";
    setting.setLocalOverride("translateTarget", "ja", "fr");
    const backup = copy(SettingUtil.exportSetting(setting));

    const local = createArea("local");
    const target = await open(local);
    expect(await SettingUtil.importSetting(target, backup)).toBe(true);
    expect(local.data.historyList).toEqual([{ sourceText: "a" }]);
    expect(local.data.ttsVoice_ko).toBe("BingTTS_ko-KR-SunHiNeural");
    expect(target.translateTarget).toBe("fr");
  });

  test("migrates an old backup and drops what does not fit", async () => {
    const local = createArea("local");
    const setting = await open(local);
    await SettingUtil.importSetting(setting, {
      keyToggleMouseoverTextType: "AltLeft",
      translatorVendor: "noSuchEngine",
      websiteExcludeList: "a.com",
      unknownKey: "x",
      syncSetting: "true",
      historyList: [null, { sourceText: "a" }],
    });
    expect(setting.keyHoldMouseoverTextType).toBe("AltLeft");
    expect(setting.translatorVendor).toBe(defaultData.translatorVendor);
    expect(setting.websiteExcludeList).toEqual(defaultData.websiteExcludeList);
    expect(setting.unknownKey).toBeUndefined();
    expect(setting.syncSetting).toBe("false");
    expect(setting.historyList).toEqual([{ sourceText: "a" }]);
  });

  test("rejects a file that is not a backup", async () => {
    const local = createArea("local");
    const setting = await open(local);
    for (const data of [null, "text", 1, [], {}, { foo: 1 }]) {
      expect(await SettingUtil.importSetting(setting, data)).toBe(false);
    }
    expect(local.writes).toEqual([]);
  });
});

test("an old backup without groups keeps the current group names", async () => {
  const setting = await open(createArea("local"));
  setting.wordGroups = setting.wordGroups.map((g) => ({ ...g, name: `my ${g.id}` }));
  await SettingUtil.importSetting(setting, { historyRecordActions: ["select"] });
  const group = setting.wordGroups.find((g) => g.id === 1);
  expect([group.name, group.key]).toEqual(["my 1", "select"]);
});

describe("migration", () => {
  test("record-when moves to group 1 on load, once", async () => {
    const local = createArea("local", {
      historyRecordActions: ["select", "mouseover"],
      keyToggleMouseoverTextType: "AltLeft",
    });
    const setting = await open(local);
    await tick();
    expect(setting.wordGroups.find((g) => g.id === 1).key).toBe("both");
    expect(local.data.wordGroups.find((g) => g.id === 1).key).toBe("both");
    expect(local.data.historyRecordActions).toEqual([]);
    expect(local.data.keyHoldMouseoverTextType).toBe("AltLeft");
    expect(local.data).not.toHaveProperty("keyToggleMouseoverTextType");
    expect(migrateSettingData(copy(local.data))).toBe(false);
  });

  test("old group 0 becomes group 1 with all presets", () => {
    const data = {
      wordGroups: [
        { id: 0, name: "Default" },
        { id: 7, name: "mine" },
      ],
    };
    expect(migrateSettingData(data)).toBe(true);
    expect(data.wordGroups.map((g) => g.id).sort()).toEqual([1, 2, 3, 4, 5, 7]);
    expect(data.wordGroups[0].name).toBe("Group 1");
  });

  test("the retired GitHub Models provider becomes custom", () => {
    expect(Object.values(settingDict.llmProvider.optionList)).not.toContain("githubModels");
    const active = {
      llmApiEndpoint: "https://models.inference.ai.azure.com",
      llmApiKey: "K",
      llmModel: "m",
    };
    const plain = { llmProvider: "githubModels", ...active };
    migrateSettingData(plain);
    expect(plain).toEqual({ llmProvider: "custom", ...active });

    const custom = { apiEndpoint: "http://localhost:1", apiKey: "C", model: "c" };
    const both = {
      llmProvider: "githubModels",
      ...active,
      llmProviderSettings: { custom },
    };
    migrateSettingData(both);
    expect(both.llmApiEndpoint).toBe("http://localhost:1");
    expect(both.llmApiKey).toBe("C");
    expect(both.llmProviderSettings.custom).toEqual(custom);
    expect(both.llmProviderSettings.githubModels.apiKey).toBe("K");
  });

  test("current settings are left alone", () => {
    const data = copy(defaultData);
    expect(migrateSettingData(data)).toBe(false);
    expect(data).toEqual(copy(defaultData));
  });
});

describe("sync", () => {
  async function firstDevice() {
    const sync = createArea("sync");
    const local = createArea("local");
    const setting = await open(local, sync);
    setting.syncSetting = "true";
    setting.translateTarget = "ja";
    setting.llmApiKey = "KEY";
    setting.historyList = [{ sourceText: "a" }];
    await setting.save();
    await tick();
    return { sync, local, setting };
  }

  test("the first device uploads its config without history", async () => {
    const { sync } = await firstDevice();
    expect(sync.data.translateTarget).toBe("ja");
    expect(sync.data).not.toHaveProperty("historyList");
    expect(sync.data).not.toHaveProperty("wordGroups");
    expect(sync.data).not.toHaveProperty("syncSetting");
  });

  test("a second device takes the cloud values when switched on", async () => {
    const { sync, setting: a } = await firstDevice();
    const localB = createArea("local", { translateTarget: "de" });
    const b = await open(localB, sync);
    b.syncSetting = "true";
    await b.save();
    await tick();
    expect(sync.data.translateTarget).toBe("ja");
    expect(a.translateTarget).toBe("ja");
    expect(a.llmApiKey).toBe("KEY");
    expect(b.translateTarget).toBe("ja");
    expect(localB.data.translateTarget).toBe("ja");
  });

  test("a device with sync off ignores sync events", async () => {
    const { sync, setting: a } = await firstDevice();
    const localC = createArea("local");
    const c = await open(localC, sync);
    const before = c.translateTarget;
    useDevice(createArea("local"), sync);
    a.translateTarget = "fr";
    await a.save();
    await tick();
    expect(sync.data.translateTarget).toBe("fr");
    expect(c.translateTarget).toBe(before);
  });

  test("a value too big for sync is removed from the cloud", async () => {
    const { sync, local, setting } = await firstDevice();
    useDevice(local, sync);
    setting.websiteExcludeList = ["old.com"];
    await setting.save();
    expect(sync.data.websiteExcludeList).toEqual(["old.com"]);
    setting.websiteExcludeList = Array.from(
      { length: 600 },
      (_, i) => `site${i}.example.com`
    );
    await setting.save();
    expect(sync.data).not.toHaveProperty("websiteExcludeList");
    expect((await open(local, sync)).websiteExcludeList.length).toBe(600);
  });

  test("a failed upload keeps the local value and is retried", async () => {
    const { sync, local, setting } = await firstDevice();
    useDevice(local, sync);
    sync.failKey = "translateTarget";
    setting.translateTarget = "fr";
    await setting.save();
    expect(sync.data.translateTarget).toBe("ja");
    const restarted = await open(local, sync);
    expect(restarted.translateTarget).toBe("fr");

    sync.failKey = null;
    restarted.tooltipFontSize = "20";
    await restarted.save();
    expect(sync.data.translateTarget).toBe("fr");
    expect(local.data.syncPendingKeys).toEqual([]);
  });

  test("switching sync off keeps the values that came from the cloud", async () => {
    const { sync } = await firstDevice();
    const localB = createArea("local", { syncSetting: "true" });
    const b = await open(localB, sync);
    expect(b.translateTarget).toBe("ja");
    b.syncSetting = "false";
    await b.save();
    expect(localB.data.translateTarget).toBe("ja");
  });

  test("a synced unknown engine falls back to the default", async () => {
    const sync = createArea("sync", { translatorVendor: "gone" });
    const local = createArea("local", { syncSetting: "true" });
    const setting = await open(local, sync);
    expect(setting.translatorVendor).toBe(defaultData.translatorVendor);
  });
});

test("parseLocaleLang returns codes of the language list", () => {
  const expected = {
    "ko-KR": "ko",
    "en-US": "en",
    en_US: "en",
    "pt-BR": "pt",
    "zh-CN": "zh-CN",
    "zh-TW": "zh-TW",
    "zh-HK": "zh-TW",
    "zh-Hant-TW": "zh-TW",
    "zh-Hans-CN": "zh-CN",
    zh: "zh-CN",
    "fil-PH": "fil",
    tl: "fil",
    "nb-NO": "no",
    jv: "jw",
    he: "iw",
  };
  for (const locale in expected) {
    expect([locale, SettingUtil.parseLocaleLang(locale)]).toEqual([
      locale,
      expected[locale],
    ]);
  }
});

test("cantonese voices stay out of the chinese lists", async () => {
  const voices = await SettingUtil.getAllVoiceList();
  expect(voices["zh-TW"].join()).not.toContain("zh-HK");
  expect(voices["yue"].join()).toContain("zh-HK");
  expect(voices["fil"].length).toBeGreaterThan(1);
});

test("every LLM provider in the menu has an endpoint", () => {
  const { settingDict, llmProviderEndpoints } = require("/src/util/setting_default.js");
  const providers = Object.values(settingDict.llmProvider.optionList);
  expect(providers.sort()).toEqual(Object.keys(llmProviderEndpoints).sort());
});
