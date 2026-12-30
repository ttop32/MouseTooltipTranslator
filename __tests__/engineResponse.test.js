// no network - fetch is replaced, only request building and parsing is checked
let answer;
const requests = [];
global.fetch = async (request) => {
  requests.push({
    url: request.url,
    body: await request.clone().text(),
    headers: Object.fromEntries(request.headers),
  });
  const res = typeof answer === "function" ? answer(request) : answer;
  return res instanceof Response ? res : new Response(JSON.stringify(res));
};

const google = require("../src/translator/google").default;
const bing = require("../src/translator/bing").default;
const yandex = require("../src/translator/yandex").default;
const deepl = require("../src/translator/deepl").default;
const papago = require("../src/translator/papago").default;
const localLlm = require("../src/translator/localLlm").default;

beforeEach(() => (requests.length = 0));

test("yandex sends the text as it is", async () => {
  answer = { code: 200, text: ["x"], lang: "en-ko" };
  for (const text of ["Tom & Jerry", "C++ code", "50%25 off", "a&lang=fr"]) {
    await yandex.translate(text, "auto", "ko");
    const body = new URLSearchParams(requests.pop().body);
    expect(Object.fromEntries(body)).toEqual({ lang: "ko", text });
  }
});

test("yandex and deepl fail for zh-TW without asking", async () => {
  expect(await yandex.translate("hi", "en", "zh-TW")).toBeUndefined();
  expect(await deepl.translate("hi", "en", "zh-TW")).toBeUndefined();
  expect(requests).toEqual([]);
});

test("papago", async () => {
  answer = { translatedText: "안녕", srcLangType: "en" };
  const res = await papago.translate("hi", "auto", "ko");
  expect(res).toMatchObject({ targetText: "안녕", sourceLang: "en", targetLang: "ko" });
  expect(requests.length).toBe(1);
});

test("an answer without a translation is a failure", async () => {
  answer = { src: "en" };
  expect(await google.translate("hi", "auto", "ko")).toBeUndefined();
  answer = new Response("", { status: 403 });
  expect(await google.translate("hi", "auto", "ko")).toBeUndefined();
  expect(google.lastError).toBe("HTTP 403");
});

test("google posts text that does not fit in a url", async () => {
  answer = { src: "ko", sentences: [{ trans: "ok" }] };
  const text = "안녕 & ".repeat(1000);
  expect((await google.translate(text, "auto", "en")).targetText).toBe("ok");
  expect(new URLSearchParams(requests[0].body).get("q")).toBe(text);
  expect(requests[0].url.length).toBeLessThan(200);
});

test("bing keeps the requested language and drops a refused token", async () => {
  let tokens = 0;
  let refused = true;
  answer = (request) => {
    if (request.url.includes("/translator")) {
      tokens++;
      return new Response(
        'IG:"A" data-iid="B" params_AbusePreventionHelper = [1,"t",3600000]'
      );
    }
    return refused
      ? { statusCode: 400 }
      : [{ detectedLanguage: { language: "fr" }, translations: [{ text: "x" }] }];
  };
  expect(await bing.translate("hi", "auto", "pt-BR")).toBeUndefined();
  refused = false;
  const res = await bing.translate("hi", "auto", "pt-BR");
  expect(tokens).toBe(2);
  expect(res).toMatchObject({ sourceLang: "fr", targetLang: "pt-BR" });
  expect(bing.decodeLangCode("pt")).toBe("pt");
  expect(bing.decodeLangCode("ku")).toBe("ckb");
  expect(bing.decodeLangCode("kmr")).toBe("ku");
});

describe("localLlm", () => {
  const settings = { llmApiEndpoint: "https://api.anthropic.com/v1//", llmModel: "m", llmApiKey: "k" };
  const ask = async (content) => {
    answer = { choices: [{ message: { content } }] };
    return await localLlm.translate("text", "auto", "zh-CN", settings);
  };

  test("request", async () => {
    await ask("en\tx");
    expect(requests[0].url).toBe("https://api.anthropic.com/v1/chat/completions");
    expect(JSON.parse(requests[0].body)).not.toHaveProperty("temperature");
    expect(requests[0].headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
  });

  test("reply parsing", async () => {
    const parsed = async (content) => {
      const res = await ask(content);
      return res && [res.sourceLang, res.targetText];
    };
    expect(await parsed("<think>\nhm\n</think>\n\nen\t안녕")).toEqual(["en", "안녕"]);
    expect(await parsed("zh\t你好")).toEqual(["zh-CN", "你好"]);
    expect(await parsed("en\n안녕")).toEqual(["en", "안녕"]);
    expect(await parsed("Ja\nvielleicht")).toEqual(["", "Ja\nvielleicht"]);
    expect(await parsed("")).toBeUndefined();
  });

  test("tells why it failed", async () => {
    answer = new Response("{}", { status: 401 });
    expect(await localLlm.translate("t", "auto", "ko", settings)).toBeUndefined();
    expect(localLlm.lastError).toBe("HTTP 401");
    expect(await localLlm.translate("t", "auto", "ko", {})).toBeUndefined();
    expect(localLlm.lastError).toMatch(/not configured/);
  });
});
