// no network - language bookkeeping of the netflix and dom subtitle adapters
global.window = {
  location: { href: "https://example.com" },
  addEventListener: () => {},
};

jest.mock("jquery", () => () => ({}));
jest.mock("webextension-polyfill", () => ({ runtime: { id: null } }), {
  virtual: true,
});
jest.mock("/src/translator/translateCaller.js", () => ({
  translate: async ({ text, targetLang }) => ({
    targetText: `${targetLang}:${text}`,
  }),
}));

const Netflix = require("../src/subtitle/netflix.js").default;
const Arte = require("../src/subtitle/arte.js").default;

test("netflix keeps the language and video a subtitle was requested for", async () => {
  let handler;
  let track = { bcp47: "ko" };
  let movieId = 1;
  Netflix.setting = { detectSubtitle: "dualsub", translateTarget: "ko" };
  Netflix.interceptor = { apply() {}, on: (name, fn) => (handler = fn) };
  Netflix.getPlayer = () => ({
    getMovieId: () => movieId,
    getTimedTextTrack: () => track,
  });
  Netflix.rawFetch = async () => {
    track = { bcp47: "en" };
    movieId = 2;
    return { text: async () => "<tt/>" };
  };
  global.DOMParser = class {
    parseFromString() {
      return { getElementsByTagName: () => [], querySelector: () => null };
    }
  };
  await Netflix.interceptCaption();
  await handler({
    request: { url: "https://a.nflxvideo.net/?o=1", respondWith() {} },
  });
  expect(Object.keys(Netflix.sub)).toEqual(["1"]);
  expect(Object.keys(Netflix.sub[1])).toEqual(["ko"]);
});

test("dom subtitles do not reuse a translation of another target language", async () => {
  const shown = [];
  Arte.applyTranslation = (el, original, translated) => shown.push(translated);
  const show = async (translateTarget) => {
    Arte.setting = { detectSubtitle: "dualsub", translateTarget };
    Arte.lastText = "Bonjour";
    Arte.translateInPlace({ replaceChildren() {} }, "Bonjour");
    await new Promise((resolve) => setTimeout(resolve, 10));
  };
  await show("ko");
  await show("ja");
  await show("ko");
  expect(shown).toEqual(["ko:Bonjour", "ja:Bonjour", "ko:Bonjour"]);
});
