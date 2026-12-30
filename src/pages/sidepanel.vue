<template>
  <popupWindow>
    <v-toolbar color="primary" dark density="compact">
      <v-btn
        icon
        size="x-small"
        variant="text"
        class="ml-1"
        @click="$router.push('/')"
        :title="$t('Back') || 'Back to main menu'"
      >
        <v-icon size="18">mdi-arrow-left</v-icon>
      </v-btn>
      <v-toolbar-title class="text-subtitle-1 font-weight-bold ml-1 text-truncate">
        {{ $t("Side_Panel") || "Mouse Tooltip Side Panel" }}
      </v-toolbar-title>
      <v-spacer></v-spacer>
      <v-btn
        icon
        size="small"
        @click="$router.push('/')"
        :title="$t('Settings') || 'Settings'"
      >
        <v-icon size="20">mdi-cog</v-icon>
      </v-btn>
      <v-btn
        icon
        size="small"
        @click="$router.push('/saved')"
        :title="$t('Saved_Words') || 'Saved Words'"
      >
        <v-icon size="20">mdi-bookmark-multiple</v-icon>
      </v-btn>
    </v-toolbar>

    <v-tabs v-model="activeTab" density="compact" color="primary" grow>
      <v-tab value="translate">
        <v-icon start size="18">mdi-translate</v-icon>
        Translate & AI
      </v-tab>
      <v-tab value="history">
        <v-icon start size="18">mdi-history</v-icon>
        History
      </v-tab>
    </v-tabs>

    <v-tabs-window v-model="activeTab" class="sidepanel-scroll pa-3">
      <!-- Tab 1: Long-text Translator + AI Q&A -->
      <v-tabs-window-item value="translate">
        <div class="d-flex align-center ga-2 mb-2">
          <v-autocomplete
            v-model="sourceLang"
            :items="sourceLangItems"
            label="From"
            density="compact"
            variant="outlined"
            auto-select-first
            hide-details
          />
          <v-btn icon size="small" variant="text" @click="swapLanguages" title="Swap">
            <v-icon>mdi-swap-horizontal</v-icon>
          </v-btn>
          <v-autocomplete
            v-model="targetLang"
            :items="targetLangItems"
            label="To"
            density="compact"
            variant="outlined"
            auto-select-first
            hide-details
          />
        </div>

        <v-textarea
          v-model="inputText"
          label="Paste text or grab selection from the active page"
          variant="outlined"
          rows="5"
          auto-grow
          clearable
          hide-details
          :dir="inputDir"
          :class="['mb-2', 'sidepanel-input', { 'is-rtl': inputDir === 'rtl' }]"
        />

        <div class="d-flex flex-wrap ga-2 mb-3">
          <v-btn
            color="primary"
            variant="flat"
            size="small"
            :loading="loadingTranslate"
            prepend-icon="mdi-translate"
            @click="runTranslate"
          >
            Translate
          </v-btn>
          <v-btn
            color="secondary"
            variant="tonal"
            size="small"
            prepend-icon="mdi-selection-search"
            @click="grabPageSelection"
          >
            Grab Selection
          </v-btn>
          <v-btn
            variant="outlined"
            size="small"
            :loading="loadingAi"
            prepend-icon="mdi-robot-outline"
            @click="runAiExplain"
          >
            Ask AI / Explain
          </v-btn>
        </div>

        <v-text-field
          v-model="aiPrompt"
          label="Optional AI instruction (e.g. Explain grammar, summarize, give examples)"
          density="compact"
          variant="outlined"
          hide-details
          :dir="aiPromptDir"
          :class="['mb-3', 'sidepanel-input', { 'is-rtl': aiPromptDir === 'rtl' }]"
        />

        <v-card v-if="translatedText" variant="tonal" class="pa-3 mb-3">
          <div class="d-flex align-center justify-space-between mb-1">
            <span class="text-caption font-weight-bold text-primary">Translation</span>
            <div class="d-flex ga-1">
              <v-btn icon size="x-small" variant="text" @click="speak(translatedText, targetLang)" title="Listen">
                <v-icon size="16">mdi-volume-high</v-icon>
              </v-btn>
              <v-btn icon size="x-small" variant="text" @click="copyText(translatedText)" title="Copy">
                <v-icon size="16">mdi-content-copy</v-icon>
              </v-btn>
            </div>
          </div>
          <div
            :dir="translatedDir"
            :class="['sidepanel-result', { 'is-rtl-text': translatedDir === 'rtl' }]"
          >
            {{ translatedText }}
          </div>
        </v-card>

        <v-card v-if="aiResponse" variant="outlined" class="pa-3 mb-3">
          <div class="d-flex align-center justify-space-between mb-1">
            <span class="text-caption font-weight-bold text-secondary">AI Response</span>
            <v-btn icon size="x-small" variant="text" @click="copyText(aiResponse)" title="Copy">
              <v-icon size="16">mdi-content-copy</v-icon>
            </v-btn>
          </div>
          <div
            :dir="aiResponseDir"
            :class="['sidepanel-result', { 'is-rtl-text': aiResponseDir === 'rtl' }]"
          >
            {{ aiResponse }}
          </div>
        </v-card>

        <v-alert
          v-if="errorMsg"
          type="warning"
          density="compact"
          variant="tonal"
          closable
          @click:close="errorMsg = ''"
        >
          {{ errorMsg }}
        </v-alert>
      </v-tabs-window-item>

      <!-- Tab 2: Quick History Search -->
      <v-tabs-window-item value="history">
        <v-text-field
          v-model="historySearch"
          label="Search history..."
          prepend-inner-icon="mdi-magnify"
          density="compact"
          variant="outlined"
          clearable
          hide-details
          :dir="detectDir(historySearch, 'auto')"
          :class="['mb-2', 'sidepanel-input', { 'is-rtl': detectDir(historySearch, 'auto') === 'rtl' }]"
        />
        <div v-if="!filteredHistory.length" class="text-medium-emphasis text-body-2 pa-4 text-center">
          No matching history entries yet.
        </div>
        <v-card
          v-for="(item, idx) in filteredHistory"
          :key="idx"
          variant="outlined"
          class="pa-2 mb-2"
        >
          <div
            :dir="detectDir(item.sourceText, item.sourceLang)"
            :class="['text-body-2 font-weight-medium sidepanel-result', { 'is-rtl-text': detectDir(item.sourceText, item.sourceLang) === 'rtl' }]"
          >
            {{ item.sourceText }}
          </div>
          <div
            :dir="detectDir(item.targetText, item.targetLang)"
            :class="['text-body-2 text-primary mt-1 sidepanel-result', { 'is-rtl-text': detectDir(item.targetText, item.targetLang) === 'rtl' }]"
          >
            {{ item.targetText }}
          </div>
          <div class="d-flex justify-end ga-1 mt-1">
            <v-btn icon size="x-small" variant="text" @click="speak(item.targetText, item.targetLang)">
              <v-icon size="15">mdi-volume-high</v-icon>
            </v-btn>
            <v-btn icon size="x-small" variant="text" @click="copyText(item.targetText)">
              <v-icon size="15">mdi-content-copy</v-icon>
            </v-btn>
          </div>
        </v-card>
      </v-tabs-window-item>
    </v-tabs-window>
  </popupWindow>
</template>

<script>
import browser from "webextension-polyfill";
import ky from "ky";
import { mapState } from "pinia";
import { useSettingStore } from "/src/stores/setting.js";
import * as util from "/src/util";
import { langList, getRtlDir } from "/src/util/lang.js";

const RTL_CHAR_RE = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;

function detectTextDirection(text, langCode) {
  if (text && text.trim()) {
    // Prefer actual script of the text so RTL works accurately even in "auto" mode
    const firstStrong = text.match(/[\p{L}]/u)?.[0] || "";
    if (RTL_CHAR_RE.test(firstStrong) || RTL_CHAR_RE.test(text.slice(0, 40))) {
      return "rtl";
    }
    return "ltr";
  }
  return langCode && langCode !== "auto" ? getRtlDir(langCode) : "ltr";
}

export default {
  name: "SidePanelView",
  data() {
    return {
      activeTab: "translate",
      sourceLang: "auto",
      targetLang: "en",
      inputText: "",
      translatedText: "",
      aiPrompt: "",
      aiResponse: "",
      errorMsg: "",
      loadingTranslate: false,
      loadingAi: false,
      historySearch: "",
      latestHistory: null,
    };
  },
  computed: {
    ...mapState(useSettingStore, ["setting"]),
    inputDir() {
      return detectTextDirection(this.inputText, this.sourceLang);
    },
    aiPromptDir() {
      return detectTextDirection(this.aiPrompt, "auto");
    },
    translatedDir() {
      return detectTextDirection(this.translatedText, this.targetLang);
    },
    aiResponseDir() {
      return detectTextDirection(this.aiResponse, this.targetLang);
    },
    sourceLangItems() {
      return [
        { title: "Auto", value: "auto" },
        ...Object.entries(langList).map(([title, value]) => ({ title, value })),
      ];
    },
    targetLangItems() {
      return Object.entries(langList).map(([title, value]) => ({ title, value }));
    },
    filteredHistory() {
      const list = this.latestHistory || this.setting?.historyList || [];
      const q = (this.historySearch || "").trim().toLowerCase();
      const filtered = q
        ? list.filter(
            (item) =>
              item?.sourceText?.toLowerCase().includes(q) ||
              item?.targetText?.toLowerCase().includes(q)
          )
        : list;
      return filtered.slice(0, 60);
    },
  },
  watch: {
    "setting.translateTarget": {
      immediate: true,
      handler(val) {
        if (val) this.targetLang = val;
      },
    },
  },
  created() {
    browser.storage.onChanged.addListener(this.onStorageChanged);
  },
  beforeUnmount() {
    browser.storage.onChanged.removeListener(this.onStorageChanged);
  },
  methods: {
    getRtlDir,
    onStorageChanged(changes, area) {
      if (area === "local" && changes.historyList) {
        this.latestHistory = changes.historyList.newValue || [];
      }
    },
    detectDir(text, langCode) {
      return detectTextDirection(text, langCode);
    },
    swapLanguages() {
      if (this.sourceLang === "auto") return;
      const prev = this.sourceLang;
      this.sourceLang = this.targetLang;
      this.targetLang = prev;
    },
    async grabPageSelection() {
      this.errorMsg = "";
      try {
        const tabs = await browser.tabs.query({
          active: true,
          currentWindow: true,
        });
        if (!tabs?.[0]?.id) return;
        const res = await browser.tabs.sendMessage(tabs[0].id, {
          type: "getSelectionText",
        });
        if (res?.text) {
          this.inputText = res.text;
        } else {
          this.errorMsg = "No selected text found on the active tab.";
        }
      } catch (e) {
        this.errorMsg = "Could not read selection from the active tab.";
      }
    },
    async runTranslate() {
      if (!this.inputText?.trim()) return;
      this.errorMsg = "";
      this.loadingTranslate = true;
      try {
        const res = await util.requestTranslate(
          this.inputText.trim(),
          this.sourceLang,
          this.targetLang,
          this.setting?.translateReverseTarget || "null"
        );
        this.translatedText = res?.targetText || "";
      } catch (e) {
        this.errorMsg = "Translation failed. Check your active translator settings.";
      } finally {
        this.loadingTranslate = false;
      }
    },
    async runAiExplain() {
      if (!this.inputText?.trim()) return;
      this.errorMsg = "";
      const endpoint = (this.setting?.llmApiEndpoint || "").replace(/\/$/, "");
      const model = this.setting?.llmModel || "";
      const apiKey = this.setting?.llmApiKey || "";
      if (!endpoint || !model) {
        this.errorMsg =
          "Configure your LLM API Endpoint & Model in Settings first (OpenAI, Gemini, Claude, or Ollama).";
        return;
      }

      this.loadingAi = true;
      try {
        const headers = { "Content-Type": "application/json" };
        if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
        const promptText =
          this.aiPrompt?.trim() ||
          `Translate to ${this.targetLang} and briefly explain key vocabulary or grammar.`;
        const res = await ky
          .post(`${endpoint}/chat/completions`, {
            headers,
            timeout: 60000,
            retry: 0,
            json: {
              model,
              messages: [
                {
                  role: "system",
                  content:
                    "You are a concise, helpful bilingual reading and translation assistant.",
                },
                {
                  role: "user",
                  content: `${promptText}\n\nText:\n${this.inputText.trim()}`,
                },
              ],
              temperature: 0.3,
            },
          })
          .json();
        this.aiResponse = res?.choices?.[0]?.message?.content?.trim() || "";
      } catch (e) {
        this.errorMsg = "AI request failed. Check your LLM endpoint, model, and API key.";
      } finally {
        this.loadingAi = false;
      }
    },
    speak(text, lang) {
      if (!text) return;
      util.requestTTSSingle(text, lang || this.targetLang);
    },
    copyText(text) {
      if (!text) return;
      navigator.clipboard?.writeText(text);
    },
  },
};
</script>

<style scoped>
.sidepanel-scroll {
  height: calc(100vh - 96px);
  overflow-y: auto;
}
.sidepanel-result {
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.7;
  unicode-bidi: plaintext;
}
.is-rtl-text {
  direction: rtl;
  text-align: right;
  unicode-bidi: plaintext;
}
.sidepanel-input.is-rtl :deep(textarea),
.sidepanel-input.is-rtl :deep(input) {
  direction: rtl !important;
  text-align: right !important;
  unicode-bidi: plaintext !important;
}
</style>
