import ky from "ky";
import BaseTranslator from "./baseTranslator";
import { langList } from "/src/util/lang.js";

const langCodeToName = Object.fromEntries(
  Object.entries(langList).map(([name, code]) => [code, name])
);

function langName(code) {
  return langCodeToName[code] || code;
}

// api.anthropic.com refuses browser origins unless this header opts in
const anthropicHeaders = { "anthropic-dangerous-direct-browser-access": "true" };

function isAnthropic(endpoint) {
  return /^https:\/\/api\.anthropic\.com\//.test(endpoint);
}

function getHeaders(endpoint, apiKey) {
  return {
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...(isAnthropic(endpoint) ? anthropicHeaders : {}),
  };
}

// last config we already warned about — only warn again when it changes
let lastWarnConfigKey = null;

export default class localLlm extends BaseTranslator {
  static async translate(text, sourceLang, targetLang, settings) {
    const endpoint = settings?.llmApiEndpoint || "";
    const model = settings?.llmModel || "";
    if (!endpoint || !model) {
      const key = `${endpoint}|${model}`;
      if (lastWarnConfigKey !== key) {
        console.warn(
          "[localLlm] Skipping translation: API endpoint or model not configured"
        );
        lastWarnConfigKey = key;
      }
      this.lastError = "API endpoint or model not configured";
      return;
    }
    return await super.translate(text, sourceLang, targetLang, settings);
  }

  static async requestTranslate(text, sourceLang, targetLang, settings) {
    const model = settings?.llmModel || "";
    const target = langName(targetLang);
    const instruction =
      sourceLang && sourceLang !== "auto"
        ? `Translate from ${langName(sourceLang)} to ${target}.`
        : `Translate to ${target}.`;
    // lines are matched with their originals afterwards
    const lineRule = text.includes("\n") ? " Keep every line on its own line." : "";

    return await this.requestChat(settings, model, [
      {
        role: "system",
        content:
          "Reply only: source ISO 639-1 code (zh-CN or zh-TW for Chinese), a tab, then the translation.",
      },
      {
        role: "user",
        content: `${instruction}${lineRule}\n<text>\n${text}\n</text>`,
      },
    ]);
  }

  // No temperature: newer OpenAI and Claude models answer 400 when it is set.
  static async requestChat(settings, model, messages) {
    const endpoint = (settings?.llmApiEndpoint || "").replace(/\/+$/, "");
    return await ky
      .post(`${endpoint}/chat/completions`, {
        headers: getHeaders(endpoint, settings?.llmApiKey),
        timeout: 60000,
        retry: 0,
        json: { model, messages },
      })
      .json();
  }

  static getContent(res) {
    // local reasoning models put their thoughts in front of the answer
    return (res?.choices?.[0]?.message?.content || "")
      .replace(/^[\s\S]*?<\/think>/i, "")
      .trim();
  }

  static async wrapResponse(res, text, sourceLang, targetLang) {
    const raw = this.getContent(res);
    // expected "<iso code>\t<translation>"; parse tolerantly — if it doesn't
    // match (model ignored the format), treat the whole reply as the translation
    // so nothing regresses. detectedLang lets same-language skip / source TTS work.
    let detectedLang = "";
    let targetText = raw;
    const match =
      raw.match(/^([a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?) *(?:\t|\\t)+([\s\S]+)$/) ||
      raw.match(/^([a-z]{2,3}(?:-[a-zA-Z]{2,4})?) *\n+([\s\S]+)$/);
    if (match) {
      detectedLang = match[1];
      targetText = match[2].trim();
    }
    return {
      targetText,
      detectedLang,
      transliteration: "",
    };
  }

  // Accepts OpenAI ({data:[{id}]}) and Ollama ({models:[{name}]}) shapes;
  // other gateways may use {model:"..."} which we also try.
  static async getModels(endpoint, apiKey, provider) {
    if (!endpoint) throw new Error("LLM API endpoint is not set");
    const res = await ky
      .get(`${endpoint.replace(/\/+$/, "")}/models`, {
        // the model list is not part of anthropic's openai-compatible api
        headers: isAnthropic(endpoint)
          ? {
              ...anthropicHeaders,
              "x-api-key": apiKey,
              "anthropic-version": "2023-06-01",
            }
          : getHeaders(endpoint, apiKey),
        timeout: 15000,
        retry: 0,
      })
      .json();
    const models = res.data || res.models || [];
    if (provider === "infron") {
      // Infron also lists media, embeddings and Responses-only models.
      if (res.success !== true || !Array.isArray(res.data)) {
        throw new Error("Could not load Infron models");
      }
      return models
        .filter((m) =>
          typeof m?.id === "string" && m.id.trim() &&
          m.category_type === "LLM" && !m.deprecated && !m.is_display_only &&
          Array.isArray(m.supported_endpoint_types) &&
          m.supported_endpoint_types.includes("openai")
        )
        .map((m) => m.id);
    }
    if (provider === "llmhub") {
      // This catalog also lists Responses-only and Gemini image routes.
      return models
        .filter((m) =>
          typeof m?.id === "string" && m.id.trim() &&
          Array.isArray(m.supported_endpoint_types) &&
          m.supported_endpoint_types.includes("openai") &&
          !/^gemini-(?:.*-image|nano-banana)(?:-|$)/i.test(m.id)
        )
        .map((m) => m.id);
    }
    return models
      .map((m) => m.id || m.name || m.model)
      .filter(Boolean);
  }
}
