const mockEvent = () => {
  const listeners = [];
  return { listeners, addListener: (fn) => listeners.push(fn) };
};
const mockTTS = {
  stopTTS: jest.fn(),
  playTtsQueue: jest.fn(async () => {}),
  pauseResume: jest.fn(async () => {}),
};
const mockTranslate = jest.fn();
let mockBrowser;
jest.mock("webextension-polyfill", () => ({
  get runtime() { return mockBrowser.runtime; },
  get storage() { return mockBrowser.storage; },
  get tabs() { return mockBrowser.tabs; },
  get contextMenus() { return mockBrowser.contextMenus; },
  get commands() { return mockBrowser.commands; },
  get omnibox() { return mockBrowser.omnibox; },
}));
jest.mock("/src/tts", () => ({ __esModule: true, default: mockTTS }));
jest.mock("/src/translator/translateCaller.js", () => ({
  translate: (...args) => mockTranslate(...args),
}));

const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
const copy = (value) => JSON.parse(JSON.stringify(value));

function start({ local = {}, session = {}, get } = {}) {
  const area = (data) => ({
    data,
    get: async (key) => copy(key ? { [key]: data[key] } : data),
    set: async (items) => void Object.assign(data, copy(items)),
    remove: async () => {},
  });
  mockBrowser = {
    runtime: {
      onMessage: mockEvent(),
      onInstalled: mockEvent(),
      getManifest: () => ({ content_scripts: [] }),
      getURL: (path) => "chrome-extension://x/" + path,
    },
    storage: {
      local: { ...area(local), ...(get && { get }) },
      session: area(session),
      onChanged: mockEvent(),
    },
    tabs: {
      onActivated: mockEvent(),
      onRemoved: mockEvent(),
      onUpdated: mockEvent(),
      query: jest.fn(async () => [{ id: 9 }]),
      sendMessage: jest.fn(async () => ({})),
    },
    contextMenus: {
      onClicked: mockEvent(),
      removeAll: jest.fn(async () => {}),
      create: jest.fn(),
    },
    commands: { onCommand: mockEvent() },
    omnibox: { setDefaultSuggestion: jest.fn(), onInputEntered: mockEvent() },
  };
  jest.isolateModules(() => require("/src/background.js"));
}

function send(message, sender = {}) {
  return new Promise((resolve) => {
    const isAsync = mockBrowser.runtime.onMessage.listeners[0](
      message,
      sender,
      resolve
    );
    if (!isAsync) resolve({ returned: isAsync });
  });
}

const record = (sourceText, actionType) =>
  send({
    type: "recordTooltipText",
    data: { sourceText, targetText: "t:" + sourceText, actionType },
  });
const autoGroups = [
  { id: 1, name: "Group 1", key: "select" },
  { id: 2, name: "Group 2", key: "null" },
];

beforeAll(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
});
beforeEach(() => {
  jest.clearAllMocks();
  mockTranslate.mockResolvedValue({ targetText: "ok" });
});

test("registers every listener synchronously", () => {
  start({ get: () => new Promise(() => {}) });
  const { runtime, tabs, contextMenus, commands, omnibox } = mockBrowser;
  for (const event of [
    runtime.onMessage,
    runtime.onInstalled,
    tabs.onActivated,
    tabs.onRemoved,
    tabs.onUpdated,
    contextMenus.onClicked,
    commands.onCommand,
    omnibox.onInputEntered,
  ]) {
    expect(event.listeners.length).toBeGreaterThan(0);
  }
});

test("the waking message is answered once the setting is loaded", async () => {
  start({ get: () => tick(50).then(() => ({ translatorVendor: "bing" })) });
  expect(await send({ type: "translate", data: {} })).toEqual({
    targetText: "ok",
  });
  expect(mockTranslate.mock.calls[0][1].translatorVendor).toBe("bing");
});

test("answers when loading fails and retries on the next message", async () => {
  let isBroken = true;
  start({
    get: async () => {
      if (isBroken) throw new Error("storage broken");
      return {};
    },
  });
  expect(await send({ type: "translate", data: {} })).toBeUndefined();
  isBroken = false;
  expect(await send({ type: "translate", data: {} })).toEqual({
    targetText: "ok",
  });
});

test("answers when loading never finishes", async () => {
  jest.useFakeTimers();
  try {
    start({ get: () => new Promise(() => {}) });
    const response = send({ type: "exportSetting" });
    await jest.advanceTimersByTimeAsync(11000);
    expect(await response).toEqual({});
  } finally {
    jest.useRealTimers();
  }
});

test("answers when a handler throws, ignores unknown types", async () => {
  start();
  mockTranslate.mockRejectedValue(new Error("boom"));
  expect(await send({ type: "translate", data: {} })).toBeUndefined();
  mockTTS.playTtsQueue.mockRejectedValueOnce(new Error("boom"));
  expect(await send({ type: "tts", data: {} })).toEqual({});
  for (const type of ["nope", "toString", undefined]) {
    expect(await send({ type })).toEqual({ returned: false });
  }
});

test("getTabUrl and broadcastTab", async () => {
  start();
  const sender = { tab: { id: 3, url: "https://a.com/x" }, frameId: 5 };
  expect(await send({ type: "getTabUrl" }, sender)).toBe("https://a.com/x");
  expect(await send({ type: "getTabUrl" }, {})).toBe("");
  const data = { type: "toggleEnable", enabled: false };
  expect(await send({ type: "broadcastTab", data }, sender)).toEqual({});
  expect(mockBrowser.tabs.sendMessage).toHaveBeenCalledWith(3, data);
});

test("selection auto-save replaces only the selection being extended", async () => {
  const local = { wordGroups: autoGroups };
  start({ local });
  await record("apple", "select");
  await record("an apple", "select");
  expect(local.historyList.map((h) => h.sourceText)).toEqual(["an apple"]);

  await send({ type: "saveTranslation", data: { groupId: 2 } });
  await record("I ate an apple today", "select");
  expect(local.historyList.map((h) => [h.sourceText, h.groupId])).toEqual([
    ["I ate an apple today", 1],
    ["an apple", 2],
    ["an apple", 1],
  ]);
});

test("one word can be saved into several groups", async () => {
  const local = { wordGroups: autoGroups };
  start({ local });
  await record("apple", "mouseover");
  for (const groupId of [2, 2, 1]) {
    await send({ type: "saveTranslation", data: { groupId } });
  }
  expect(local.historyList.map((h) => h.groupId)).toEqual([1, 2]);
});

test("an old selection is kept", async () => {
  const old = {
    sourceText: "apple",
    actionType: "select",
    groupId: 1,
    date: "2020-01-01T00:00:00.000Z",
  };
  const local = { wordGroups: autoGroups, historyList: [old] };
  start({ local });
  await record("an apple", "select");
  expect(local.historyList.length).toBe(2);
});

test("the last translation survives a worker restart", async () => {
  const local = {};
  const session = {};
  start({ local, session });
  await record("apple", "mouseover");
  start({ local, session });
  await send({ type: "saveTranslation", data: { groupId: 2 } });
  expect(local.historyList[0]).toMatchObject({
    sourceText: "apple",
    targetText: "t:apple",
    groupId: 2,
  });
  mockBrowser.contextMenus.onClicked.listeners[0]({ menuItemId: "copy" });
  await tick();
  expect(mockBrowser.tabs.sendMessage.mock.calls.map((call) => call[1])).toEqual([
    { type: "wordSaved", text: "apple", isUpdated: false },
    { type: "CopyRequest", text: "t:apple" },
  ]);
});

test("nothing translated yet: no empty record", async () => {
  const local = {};
  start({ local });
  delete mockBrowser.storage.session;
  await send({ type: "saveTranslation", data: { groupId: 2 } });
  expect(local.historyList).toBeUndefined();
});

test("only the speaking or active tab stops reading and clears the menu", async () => {
  start();
  await send({ type: "tts", data: {} }, { tab: { id: 1 } });
  const update = (...args) =>
    mockBrowser.tabs.onUpdated.listeners.forEach((fn) => fn(...args));
  update(2, { title: "(1) mail" }, { active: false });
  update(1, { title: "x" }, { active: true });
  update(2, { status: "loading" }, { active: false });
  expect(mockTTS.stopTTS).not.toHaveBeenCalled();
  expect(mockBrowser.contextMenus.removeAll).not.toHaveBeenCalled();
  update(1, { status: "loading" }, { active: true });
  expect(mockTTS.stopTTS).toHaveBeenCalledTimes(1);
  expect(mockBrowser.contextMenus.removeAll).toHaveBeenCalledTimes(1);
});

test("a word saved again keeps one record and its flashcard progress", async () => {
  const card = { sourceText: "apple", groupId: 2, type: "reviewCard", interval: "4d" };
  const other = { sourceText: "pear", groupId: 2 };
  const local = { historyList: [other, card] };
  start({ local });
  await record("apple", "mouseover");
  await send({ type: "saveTranslation", data: { groupId: 2 } });
  expect(local.historyList.map((h) => h.sourceText)).toEqual(["apple", "pear"]);
  expect(local.historyList[0]).toMatchObject({
    type: "reviewCard",
    interval: "4d",
    targetText: "t:apple",
  });
});
