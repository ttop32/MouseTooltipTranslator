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

const merge = (source, target) =>
  Youtube.mergeSubtitles({ events: source }, { events: target }).events.map((e) => [
    e.tStartMs,
    e.tStartMs + e.dDurationMs,
    e.segs.map((s) => s.utf8).join(""),
  ]);

test("a source line without its own translation joins the line before it", () => {
  expect(
    merge(
      [cue(0, 1200, "one reason for that is"), cue(1210, 2400, "because"), cue(2410, 4000, "everybody is.")],
      [cue(0, 1200, "이유는"), cue(2410, 4000, "모두가 그렇기 때문입니다.")]
    )
  ).toEqual([
    [0, 2400, "one reason for that is because\n이유는"],
    [2410, 4000, "everybody is.\n모두가 그렇기 때문입니다."],
  ]);
});

test("every translated line is shown", () => {
  expect(
    merge([cue(0, 4000, "Long source line")], [cue(0, 2500, "첫째"), cue(2500, 4000, "둘째")])
  ).toEqual([[0, 4000, "Long source line\n첫째 둘째"]]);
});

test("source lines under one long translation become one cue, unless too long", () => {
  const long = [cue(0, 6000, "긴 번역")];
  expect(merge([cue(0, 2000, "A one"), cue(2000, 6000, "B two")], long)).toEqual([
    [0, 6000, "A one B two\n긴 번역"],
  ]);
  expect(
    merge([cue(0, 5000, "A one"), cue(5000, 9000, "B two")], [cue(0, 9000, "긴 번역")])
  ).toEqual([
    [0, 5000, "A one\n긴 번역"],
    [5000, 9000, "B two\n긴 번역"],
  ]);
});

test("a source line without its own translation joins the next line when it comes first", () => {
  expect(
    merge(
      [cue(0, 1000, "one of the"), cue(1010, 3000, "big reasons")],
      [cue(1010, 3000, "큰 이유 중 하나")]
    )
  ).toEqual([[0, 3000, "one of the big reasons\n큰 이유 중 하나"]]);
});

test("short words contained in a neighbour are kept", () => {
  expect(
    merge([cue(0, 1000, "I think it is a"), cue(1010, 1500, "is")], [cue(0, 1000, "제 생각엔")])
  ).toEqual([[0, 1500, "I think it is a is\n제 생각엔"]]);
  expect(
    merge([cue(0, 3000, "Das ist gut")], [cue(0, 2000, "This is good"), cue(2000, 3000, "is")])
  ).toEqual([[0, 3000, "Das ist gut\nThis is good is"]]);
});

test("a very long video is merged quickly", () => {
  const lines = Array.from({ length: 12000 }, (_, i) => cue(i * 1000, i * 1000 + 900, `line ${i}`));
  const start = Date.now();
  expect(merge(lines, lines)[11999][2]).toBe("line 11999\nline 11999");
  expect(Date.now() - start).toBeLessThan(500);
});

test("a translation from another time is not attached", () => {
  expect(merge([cue(0, 1000, "Hi"), cue(9000, 9900, "Bye")], [cue(0, 1000, "안녕")])).toEqual([
    [0, 1000, "Hi\n안녕"],
    [9000, 9900, "Bye"],
  ]);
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

test("netflix keeps every translated line and pairs only lines of the same time", () => {
  const line = (start, end, text) => ({ start, end, text });
  const merged = Netflix.mergeSubtitles(
    { subtitles: [line(0, 4, "Where is he?"), line(30, 33, "[door creaks]")] },
    { subtitles: [line(0, 2, "그는"), line(2, 4, "어디 있어?")] }
  );
  expect(merged.subtitles.map((s) => [s.text, s.text2])).toEqual([
    ["Where is he?", "그는 어디 있어?"],
    ["[door creaks]", undefined],
  ]);
});

test("netflix intercepts before the player is ready to ask for its subtitle", async () => {
  Netflix.interceptorLoaded = false;
  Netflix.interceptor = { apply() {}, on: jest.fn(), dispose() {} };
  Netflix.setting = { detectSubtitle: "dualsub" };
  Netflix.getPlayer = () => undefined;
  Netflix.activateCaption("https://www.netflix.com/watch/1");
  const intercepted = Netflix.interceptor.on.mock.calls.length;
  Netflix.activateCaption("https://www.netflix.com/browse"); // stops the wait
  expect(intercepted).toBe(1);
});

test("a page whose XMLHttpRequest is already wrapped keeps it", () => {
  class NativeXhr {
    #state = 0;
    get readyState() {
      return this.#state;
    }
  }
  const wrapped = new Proxy(NativeXhr, {
    construct: (target) => new Proxy(new target(), {}),
  });
  const apply = jest
    .spyOn(Netflix.interceptor, "apply")
    .mockImplementation(() => (global.XMLHttpRequest = "intercepted"));
  const nativeFetch = global.fetch;
  try {
    global.XMLHttpRequest = NativeXhr;
    Netflix.applyInterceptor();
    expect(global.XMLHttpRequest).toBe("intercepted");

    global.XMLHttpRequest = wrapped;
    Netflix.applyInterceptor();
    expect(global.XMLHttpRequest).toBe(wrapped);
  } finally {
    apply.mockRestore();
    delete global.XMLHttpRequest;
    global.fetch = nativeFetch;
  }
});
