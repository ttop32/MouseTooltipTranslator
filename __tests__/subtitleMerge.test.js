// no network - cue merging, caption urls and the netflix / dom adapters
global.window = {
  location: { href: "https://example.com", origin: "https://example.com" },
  addEventListener: () => {},
  postMessage: jest.fn(),
};
jest.mock("jquery", () => () => ({ get: () => [] }));
jest.mock("/src/util", () => ({ requestTranslate: jest.fn() }));
jest.mock("webextension-polyfill", () => ({ runtime: { id: null } }), {
  virtual: true,
});

const util = require("/src/util");
const Youtube = require("../src/subtitle/youtube.js").default;
const Netflix = require("../src/subtitle/netflix.js").default;
const Arte = require("../src/subtitle/arte.js").default;

const cue = (start, end, text, extra) => ({
  tStartMs: start,
  dDurationMs: end - start,
  segs: [{ utf8: text }],
  ...extra,
});
const parse = (events, url) =>
  Youtube.parseSubtitle({ events }, "en", url).events.map((e) => [
    e.tStartMs,
    e.tStartMs + e.dDurationMs,
    e.segs.map((s) => s.utf8).join(""),
  ]);
const asrUrl = "https://www.youtube.com/api/timedtext?v=A&kind=asr&lang=en";

test("a short written cue does not cut the long one around it", () => {
  expect(parse([cue(0, 6000, "Long"), cue(1000, 2000, "Short")])).toEqual([
    [0, 999, "Long"],
    [1000, 2000, "Long\nShort"],
    [2000, 6000, "Long"],
  ]);
  expect(parse([cue(0, 3000, "A"), cue(0, 3000, "B")])).toEqual([
    [0, 3000, "A\nB"],
  ]);
});

test("slightly overlapping written cues stay separate", () => {
  expect(
    parse([cue(0, 2050, "One."), cue(2000, 4050, "Two."), cue(4000, 6000, "3")])
  ).toEqual([
    [0, 1999, "One."],
    [2000, 3999, "Two."],
    [4000, 6000, "3"],
  ]);
});

test("auto-generated cues are still merged", () => {
  const events = [cue(0, 2000, "so today we"), cue(1500, 3500, "today we go")];
  expect(parse(events, asrUrl)).toEqual([[0, 3500, "so today we go"]]);
  expect(parse([cue(0, 4500, "long line"), cue(1000, 1500, "x")], asrUrl)).toEqual(
    [[0, 4500, "long line x"]]
  );
});

test("a human translation keeps the player's own url parameters", async () => {
  jest.spyOn(Youtube, "getYoutubeMetaDataCached").mockResolvedValue({
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [
          { kind: "asr", languageCode: "pt", baseUrl: "https://x/asr" },
          {
            languageCode: "pt-BR",
            baseUrl: "https://www.youtube.com/api/timedtext?v=A&sig=S&lang=pt-BR",
          },
        ],
      },
    },
  });
  const calls = [];
  jest.spyOn(Youtube, "rawFetch").mockImplementation(async (url) => {
    calls.push(new URL(url).searchParams);
    return { json: async () => (calls.length == 1 ? {} : { events: [1] }) };
  });
  await Youtube.requestSubtitle(`${asrUrl}&sig=OTHER&pot=TOKEN`, "pt");
  expect(Object.fromEntries(calls[0])).toEqual({
    v: "A",
    sig: "S",
    lang: "pt-BR",
    pot: "TOKEN",
    fmt: "json3",
  });
  expect(calls[1].get("tlang")).toBe("pt");
  jest.restoreAllMocks();
});

test("failed youtube metadata is asked for again", async () => {
  const api = jest
    .spyOn(Youtube, "getYoutubeMetaDataFromAPI")
    .mockResolvedValue({});
  jest
    .spyOn(Youtube, "getYoutubeMetaDataFromWatch")
    .mockResolvedValueOnce({})
    .mockResolvedValue({ videoDetails: {} });
  for (let i = 0; i < 3; i++) await Youtube.getYoutubeMetaDataCached("v");
  expect(api).toHaveBeenCalledTimes(2);
  jest.restoreAllMocks();
});

test("only the needed settings are posted to the page", () => {
  Youtube.resetInjectScript({ detectSubtitle: "dualsub", llmApiKey: "secret" });
  const { setting } = window.postMessage.mock.calls.at(-1)[0];
  expect(setting.detectSubtitle).toBe("dualsub");
  expect(setting).not.toHaveProperty("llmApiKey");
});

test("only caption requests go through the interceptor, until it is killed", async () => {
  const nativeFetch = jest.fn();
  const intercepted = jest.fn();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = nativeFetch;
  Youtube.interceptor = {
    apply: () => (globalThis.fetch = intercepted),
    dispose: () => (globalThis.fetch = nativeFetch),
    on() {},
  };
  await Youtube.interceptCaption();
  fetch("/videoplayback");
  fetch({ url: asrUrl });
  expect([nativeFetch.mock.calls.length, intercepted.mock.calls.length]).toEqual([1, 1]);
  Youtube.setting = {};
  await Youtube.activateCaption("https://www.youtube.com/feed/library");
  expect(globalThis.fetch).toBe(nativeFetch);
  expect(Youtube.interceptorLoaded).toBe(false);
  await Youtube.interceptCaption();
  await Youtube.resetInject({ detectSubtitle: "null" });
  expect(globalThis.fetch).toBe(nativeFetch);
  globalThis.fetch = originalFetch;
});

test("netflix finds a regional track and reads it under its own code", async () => {
  const tracks = [
    { trackId: "NONE", bcp47: null, isImageBased: false },
    { trackId: "1", bcp47: "es-ES", isImageBased: false },
  ];
  Netflix.sub = {};
  Netflix.getPlayer = () => ({
    getMovieId: () => 1,
    getTimedTextTrackList: () => tracks,
    setTextTrack: (t) => (Netflix.sub[1] = { [t.bcp47]: t.trackId }),
  });
  expect(await Netflix.requestTrack("es", "1")).toBe("1");
  expect(Netflix.isVideoUrl("https://www.netflix.com/browse")).toBe(false);
  Netflix.getPlayer = () => undefined;
  expect(Netflix.getVideoId()).toBeUndefined();
});

test("netflix leaves errors and binary subtitles to the player", async () => {
  let handler;
  Netflix.interceptorLoaded = false;
  Netflix.interceptor = { apply() {}, on: (name, fn) => (handler = fn) };
  await Netflix.interceptCaption();
  const respondWith = jest.fn();
  for (const response of [
    { ok: false, text: async () => "<html/>" },
    { ok: true, text: async () => "PK\u0003\u0004" },
  ]) {
    Netflix.rawFetch = async () => response;
    await handler({
      request: { url: "https://a.nflxvideo.net/?o=1", respondWith },
    });
  }
  expect(respondWith).not.toHaveBeenCalled();
});

test("dom subtitles skip the second line for excluded or same languages", async () => {
  Arte.createSubtitleEl = (text) => text;
  const shown = [];
  Arte.applyTranslation = (el, original, translated, isDual) =>
    shown.push([translated, isDual]);
  Arte.setting = {
    detectSubtitle: "dualsub",
    translateTarget: "ko",
    langExcludeList: ["fr"],
  };
  const show = async (text, result) => {
    util.requestTranslate.mockResolvedValue(result);
    Arte.lastText = text;
    Arte.translateInPlace({ replaceChildren() {} }, text);
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  await show("Oui", { targetText: "네", sourceLang: "fr", targetLang: "ko" });
  await show("네", { targetText: "네", sourceLang: "ko", targetLang: "ko" });
  await show("Yes", { targetText: "네", sourceLang: "en", targetLang: "ko" });
  await show("No", undefined);
  expect(shown).toEqual([
    ["Oui", false],
    ["네", false],
    ["네", true],
    ["No", false],
  ]);
});
