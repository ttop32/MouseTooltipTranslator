// no network - voice lookup, fallback and text splitting of read-aloud
jest.mock("webextension-polyfill", () => ({ tts: { stop: jest.fn() } }), {
  virtual: true,
});
jest.mock("/src/util", () => ({
  requestStopTtsOffscreen: jest.fn(),
  detectLangBrowser: async () => "en",
}));
jest.mock("/src/tts/tts_engine.js", () => ({
  __esModule: true,
  default: {
    BrowserTTS: { playTTSEngine: jest.fn() },
    BingTTS: { playTTSEngine: jest.fn() },
    GoogleTranslateTTS: { playTTSEngine: jest.fn() },
  },
}));

const browser = require("webextension-polyfill");
const engines = require("/src/tts/tts_engine.js").default;
const TTS = require("../src/tts/index.js").default;
const Google = require("../src/tts/engine_google_tts.js").default;

const base = { voiceVolume: "1", voiceRate: "1", voiceTarget: "source", voiceRepeat: "1" };
let now = 1000;
const play = (lang, setting, extra) =>
  TTS.playTtsQueue({
    sourceText: "hello",
    sourceLang: lang,
    timestamp: ++now,
    setting: { ...base, ...setting },
    ...extra,
  });

beforeEach(() => jest.clearAllMocks());

test("voice and rate are found by exact code, alias, then base language", async () => {
  const voices = {
    ttsVoice_pt: "BingTTS_base",
    "ttsVoice_pt-BR": "BingTTS_exact",
    ttsVoice_tl: "BingTTS_tl",
    ttsRate_pt: "2",
  };
  for (const lang of ["pt-BR", "pt-PT", "fil"]) await play(lang, voices);
  expect(
    engines.BingTTS.playTTSEngine.mock.calls.map((c) => [c[1], c[3]])
  ).toEqual([
    ["exact", 2],
    ["base", 2],
    ["tl", 1],
  ]);
});

test("an unknown language is detected instead of passed on as auto", async () => {
  await play("auto", {});
  expect(engines.BrowserTTS.playTTSEngine.mock.calls[0][2]).toBe("en");
});

test("a failed online voice is replaced by the browser voice", async () => {
  engines.BingTTS.playTTSEngine.mockRejectedValueOnce(new Error("503"));
  await play("en", { ttsVoice_en: "BingTTS_x" });
  expect(engines.BrowserTTS.playTTSEngine.mock.calls[0].slice(0, 2)).toEqual([
    "hello",
    undefined,
  ]);
});

test("a voice that fails after a stop stays silent", async () => {
  engines.BingTTS.playTTSEngine.mockImplementationOnce(async () => {
    await TTS.stopTTS(++now);
    throw new Error("503");
  });
  await play("en", { ttsVoice_en: "BingTTS_x" });
  expect(engines.BrowserTTS.playTTSEngine).not.toHaveBeenCalled();
});

test("auto reading replaces the old voice but ignores later stops", async () => {
  await play("en", {}, { noInterrupt: true });
  expect(browser.tts.stop).toHaveBeenCalledTimes(1);
  await TTS.stopTTS(++now);
  expect(browser.tts.stop).toHaveBeenCalledTimes(1);
});

test("google text is split below its length limit", () => {
  const words = "word ".repeat(100).trim();
  const list = Google.splitLongText(words);
  expect(list.every((text) => text.length <= 200)).toBe(true);
  expect(list.join(" ")).toBe(words);
  expect(Google.splitLongText("가".repeat(450)).map((t) => t.length)).toEqual([
    200, 200, 50,
  ]);
});
