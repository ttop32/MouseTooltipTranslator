// no network - the registry is mocked, see fallbackEngine.test.js
const mockCalls = [];
let mockDown = [];

jest.mock("/src/translator/index.js", () => {
  const engine = (name) => ({
    lastError: "",
    translate: async (text, sourceLang, targetLang, setting) => {
      mockCalls.push(name);
      if (mockDown.includes(name) || !targetLang) return undefined;
      return {
        targetText: `${name}${setting.llmModel || ""}(${text})`,
        sourceLang: "en",
        targetLang,
      };
    },
  });
  return {
    __esModule: true,
    default: Object.fromEntries(
      ["google", "bing", "baidu", "papago", "googleWeb", "localLlm"].map((n) => [n, engine(n)])
    ),
  };
});

const { translate } = require("../src/translator/translateCaller.js");
const setting = { fallbackTranslatorEngine: "true", translatorVendor: "google" };
const ask = async (text, targetLang, extra = {}, more = {}) => {
  mockCalls.length = 0;
  return await translate(
    { text, sourceLang: "auto", targetLang, reverseLang: "null", ...extra },
    { ...setting, ...more }
  );
};

test("asks every engine once and recovers right after an outage", async () => {
  mockDown = ["google", "bing", "baidu"];
  expect((await ask("a", "ko")).isBroken).toBe(true);
  expect(mockCalls).toEqual(["google", "bing", "baidu"]);
  mockDown = [];
  expect((await ask("b", "ko")).targetText).toBe("google(b)");
});

test("a benched engine is skipped, and skipping it does not extend the bench", async () => {
  jest.useFakeTimers({ now: Date.now() });
  mockDown = ["google"];
  await ask("c", "ja");
  mockDown = [];
  for (const text of ["d", "e", "f"]) {
    expect((await ask(text, "ja")).targetText).toBe(`bing(${text})`);
    expect(mockCalls).toEqual(["bing"]);
  }
  jest.setSystemTime(Date.now() + 1000 * 60 * 61);
  expect((await ask("g", "ja")).targetText).toBe("google(g)");
  jest.useRealTimers();
});

test("the cache knows the llm model, and failures are not cached", async () => {
  const llm = { engine: "localLlm" };
  expect((await ask("h", "ko", llm, { llmModel: "1" })).targetText).toBe("localLlm1(h)");
  expect((await ask("h", "ko", llm, { llmModel: "2" })).targetText).toBe("localLlm2(h)");
  mockDown = ["localLlm"];
  expect((await ask("i", "ko", llm)).isBroken).toBe(true);
  mockDown = [];
  expect((await ask("i", "ko", llm)).targetText).toBe("localLlm(i)");
});

test("same source and target keeps the first result", async () => {
  const same = await ask("j", "en", { reverseLang: undefined });
  expect(same.targetText).toBe("google(j)");
  expect(mockCalls).toEqual(["google"]);
});

test("blank text and unknown engines answer without throwing", async () => {
  expect((await ask(" ", "ko")).targetText).toBe("");
  expect(mockCalls).toEqual([]);
  expect((await ask("k", "ko", { engine: "removed" })).isBroken).toBe(true);
});

test("a dictionary engine is not benched by a sentence it does not know", async () => {
  const web = { engine: "googleWeb" };
  mockDown = ["googleWeb"];
  expect((await ask("how are you", "fr", web)).targetText).toBe("google(how are you)");
  mockDown = [];
  expect((await ask("pear", "fr", web)).targetText).toBe("googleWeb(pear)");
});
