<template>
  <popupWindow>
    <div class="settings-page">
    <!-- top nav bar -->
    <v-toolbar color="surface" height="48" class="settings-header">
      <v-toolbar-title
        class="text-body-large ml-3 font-weight-bold text-truncate"
        style="flex: 1 1 auto; min-width: 0;"
      >
        {{ remainSettingDesc["appName"] }}
      </v-toolbar-title>

      <div class="d-flex align-center flex-shrink-0 mr-1">
        <v-btn
          :title="$t('Search')"
          :aria-expanded="searchText != null"
          icon
          size="small"
          density="comfortable"
          @click="searchText = searchText == null ? '' : null"
        >
          <v-icon size="20">mdi-magnify</v-icon>
        </v-btn>
        <v-btn
          v-for="(iconData, iconId) in toolbarIcons"
          :key="iconId"
          :title="iconData.title"
          icon
          size="small"
          density="comfortable"
          @click="openIcon(iconData)"
        >
          <v-icon size="20">{{ iconData.icon }}</v-icon>
        </v-btn>
      </div>

      <template v-if="navLayout === 'tabs'" v-slot:extension>
        <v-tabs
          v-model="currentTab"
          center-active
          show-arrows
          slider-color="primary"
          class="custom-tabs"
          @wheel="onTabWheel"
        >
          <v-tab v-for="(tabName, tabId) in tabs" :key="tabId" :value="tabId" :text="tabName">
          </v-tab>
        </v-tabs>
      </template>
    </v-toolbar>

    <v-text-field
      v-if="searchText != null"
      v-model="searchText"
      :placeholder="$t('Search')"
      :aria-label="$t('Search')"
      prepend-inner-icon="mdi-magnify"
      variant="solo-filled"
      density="compact"
      flat
      tile
      autofocus
      hide-details
      clearable
      class="settings-search"
      @click:clear="searchText = null"
      @keydown.esc.stop.prevent="searchText = null"
    ></v-text-field>

    <!-- actions for the web page the popup was opened on -->
    <div v-if="pageState" class="page-actions">
      <v-btn
        variant="tonal"
        color="primary"
        size="small"
        :prepend-icon="pageState.isTranslated ? 'mdi-undo' : 'mdi-translate'"
        @click="translatePage"
      >
        {{ pageState.isTranslated ? $t("Show_original") : $t("Translate_this_page") }}
      </v-btn>
      <v-btn
        variant="tonal"
        size="small"
        :color="pageState.isEnabled ? undefined : 'error'"
        prepend-icon="mdi-power"
        @click="toggleOnPage"
      >
        {{ pageState.isEnabled ? $t("Pause_on_this_page") : $t("Resume_on_this_page") }}
      </v-btn>
    </div>

    <!-- Wrapped Multi-Row Pill Navigation (all tabs visible at once, zero arrow scrolling) -->
    <div v-if="navLayout === 'wrap'" class="wrap-nav-bar">
      <button
        v-for="(tabName, tabId) in tabs"
        :key="tabId"
        type="button"
        :class="['wrap-nav-pill', { active: !searchQuery && currentTab === tabId }]"
        :aria-current="currentTab === tabId ? 'page' : undefined"
        @click="openTab(tabId)"
      >
        <v-icon size="14" class="mr-1">{{ getTabIcon(tabId) }}</v-icon>
        <span class="nav-label">{{ tabName }}</span>
      </button>
    </div>

    <!-- main page contents (supports vertical sidebar rail or full-width) -->
    <div :class="['main-layout-shell', { 'has-sidebar': navLayout === 'sidebar' }]">
      <nav v-if="navLayout === 'sidebar'" class="sidebar-nav-rail">
        <button
          v-for="(tabName, tabId) in tabs"
          :key="tabId"
          type="button"
          :title="tabName"
          :class="['sidebar-nav-item', { active: !searchQuery && currentTab === tabId }]"
          :aria-current="currentTab === tabId ? 'page' : undefined"
          @click="openTab(tabId)"
        >
          <v-icon size="18">{{ getTabIcon(tabId) }}</v-icon>
          <span class="nav-label">{{ tabName }}</span>
        </button>
      </nav>

    <v-tabs-window
      :model-value="searchQuery ? 'SEARCH' : currentTab"
      @update:model-value="$event !== 'SEARCH' && (currentTab = $event)"
      :class="[
        'scroll-container',
        'layout-' + navLayout,
        { 'compact-mode': setting && setting.compactMode === 'true' },
      ]"
    >


      

        <v-tabs-window-item
          v-for="tabId in searchQuery ? ['SEARCH'] : Object.keys(tabs)"
          :key="tabId"
          :value="tabId"
          class="scrollList"
        >
        
          <!-- comment request banner -->
          <CommentBanner v-if="tabId == 'MAIN'"> </CommentBanner>

          <!-- Embedded About / Menu tab (replaces hamburger menu) -->
          <div v-if="tabId == 'ABOUT'" class="about-tab-content">
            <v-img
              height="120"
              src="/floating-maple-leaf.jpg"
              class="text-white mb-2 rounded"
              cover
            >
              <div class="d-flex align-end h-100 pa-3" style="background: linear-gradient(transparent, rgba(0,0,0,0.55));">
                <div class="text-title-large font-weight-bold text-white">
                  {{ remainSettingDesc["appName"] || "Mouse Tooltip Translator" }}
                </div>
              </div>
            </v-img>
            <v-list density="comfortable" class="pa-0">
              <v-list-item
                v-for="(aboutPageItem, key) in aboutPageList"
                :key="key"
                :title="aboutPageItem.name"
                :subtitle="aboutPageItem.sub_name"
                @click="aboutPageItem.route ? $router.push(aboutPageItem.route) : openAboutUrl(aboutPageItem.url, aboutPageItem.isPanelOpen)"
              >
                <template v-slot:prepend>
                  <v-avatar :color="aboutPageItem.color" size="34">
                    <v-icon size="20" color="white">{{ aboutPageItem.icon }}</v-icon>
                  </v-avatar>
                </template>
              </v-list-item>
            </v-list>
          </div>

          <p
            v-if="tabId == 'SEARCH' && !Object.keys(searchResult).length"
            class="pa-4 text-body-medium text-medium-emphasis"
            role="status"
          >
            {{ $t("No_results") }}
          </p>

          <v-list-item
            v-for="(option, optionName) in (tabId == 'SEARCH' ? searchResult : tabItems[tabId] || {})"
            :key="optionName"
            :link="option.optionType == 'button'"
            @click="runOption(option)"
            class="compact-list-item"
            v-show="!option.visibleWhen || option.visibleWhen(setting)"
          >
          <div class="setting-item" :class="{ modified: !isDefaultSetting(optionName) }">
            <v-lazy min-height="40" class="setting-field">

            <v-switch
              v-if="isToggle(option)"
              :model-value="setting[optionName]"
              @update:model-value="updateSetting(optionName, $event)"
              :label="option.description"
              true-value="true"
              false-value="false"
              color="primary"
              density="compact"
              inset
              hide-details
              class="setting-switch"
            />

            <!-- the voice and speed rows below are for this language -->
            <div v-else-if="option.optionType == 'voiceLang'">
              <div class="d-flex align-center">
                <v-autocomplete
                  :model-value="voiceLang"
                  @update:model-value="$event != null && (voiceLang = $event)"
                  :items="voiceLangs"
                  :label="option.description"
                  auto-select-first
                  variant="plain"
                  density="compact"
                  persistent-placeholder
                  class="compact-input"
                  hide-details="auto"
                  @focusin="$event.target.select?.()"
                ></v-autocomplete>
                <v-btn
                  icon="mdi-volume-high"
                  size="small"
                  variant="text"
                  :title="$t('Listen')"
                  @click="playVoiceSample"
                ></v-btn>
              </div>
              <div v-if="changedVoiceLangs.length" class="pb-2">
                <v-chip
                  v-for="lang in changedVoiceLangs"
                  :key="lang.value"
                  size="small"
                  class="mr-1 mb-1"
                  :color="lang.value == voiceLang ? 'primary' : undefined"
                  @click="voiceLang = lang.value"
                >
                  {{ lang.title }}
                </v-chip>
              </div>
            </div>

            <!-- searchable autocomplete for large non-numeric dropdowns (languages, voices, engines) -->
            <v-autocomplete
              v-else-if="(!option.optionType || option.optionType == 'multipleSelect') && isSearchableSelect(option)"
              :model-value="setting[optionName]"
              @update:model-value="$event != null && updateSetting(optionName, $event)"
              :items="wrapTitleValueJson(option.optionList, optionName)"
              :label="option.description"
              :multiple="option.optionType == 'multipleSelect'"
              :chips="option.optionType == 'multipleSelect'"
              :closable-chips="option.optionType == 'multipleSelect'"
              auto-select-first
              variant="plain"
              density="compact"
              persistent-placeholder
              class="compact-input"
              hide-details="auto"
              @focusin="$event.target.select?.()"
            >
            </v-autocomplete>

            <!-- standard select for compact or numeric dropdowns -->
            <v-select
              v-else-if="!option.optionType || option.optionType == 'multipleSelect'"
              :model-value="setting[optionName]"
              @update:model-value="$event != null && updateSetting(optionName, $event)"
              :items="wrapTitleValueJson(option.optionList, optionName)"
              :label="option.description"
              :multiple="option.optionType == 'multipleSelect'"
              :chips="option.optionType == 'multipleSelect'"
              :closable-chips="option.optionType == 'multipleSelect'"
              variant="plain"
              density="compact"
              persistent-placeholder
              class="compact-input"
              hide-details="auto"
            >
            </v-select>

            <!-- searchable font family selector with live typeface preview (#86) -->
            <v-autocomplete
              v-else-if="option.optionType == 'fontSelect'"
              v-model="setting[optionName]"
              :items="wrapTitleValueJson(option.optionList, optionName)"
              :label="option.description"
              auto-select-first
              variant="plain"
              density="compact"
              persistent-placeholder
              class="compact-input"
              hide-details="auto"
              @focusin="$event.target.select?.()"
            >
              <template v-slot:item="{ props, internalItem: item }">
                <v-list-item
                  v-bind="props"
                  :style="{ fontFamily: item.raw.value || 'inherit' }"
                ></v-list-item>
              </template>
              <template v-slot:selection="{ internalItem: item }">
                <span :style="{ fontFamily: item.raw.value || 'inherit' }">{{ item.title }}</span>
              </template>
            </v-autocomplete>

            <!-- combo box option -->
            <v-combobox
              v-else-if="option.optionType == 'comboBox'"
              v-model="setting[optionName]"
              :items="wrapTitleValueJson(option.optionList, optionName)"
              :label="option.description"
              item-text="text"
              item-value="val"
              tabName
              chips
              multiple
              closable-chips
              variant="plain"
              density="compact"
              persistent-placeholder
              class="compact-input"
              hide-details="auto"
            >
            </v-combobox>

            <!-- color picker option -->
            <v-text-field
              v-else-if="option.optionType == 'colorPicker'"
              v-model="setting[optionName]"
              :label="option.description"
              variant="plain"
              density="compact"
              persistent-placeholder
              v-maska="options"
              class="compact-input"
              hide-details="auto"
            >
              <template v-slot:append>
                <v-menu v-model="option.menu" :close-on-content-click="false">
                  <template v-slot:activator="{ props }">
                    <button
                      type="button"
                      :style="{ '--swatch': setting[optionName] }"
                      :aria-label="option.description"
                      v-bind="props"
                      class="color-swatch"
                    />
                  </template>
                  <v-card>
                    <v-color-picker
                      v-model="setting[optionName]"
                    ></v-color-picker>
                  </v-card>
                </v-menu>
              </template>
            </v-text-field>

            <!-- plain text / url / password input -->
            <v-text-field
              v-else-if="option.optionType == 'textField'"
              v-model="setting[optionName]"
              :label="option.description"
              :type="option.inputType || 'text'"
              :placeholder="option.placeholder || ''"
              :readonly="!!option.readonlyWhen && option.readonlyWhen(setting)"
              variant="plain"
              density="compact"
              persistent-placeholder
              class="compact-input"
              hide-details="auto"
              :hint="option.hintWhen?.(setting) || ''"
              persistent-hint
            />

            <!-- LLM model selector with fetch button -->
            <div
              v-else-if="option.optionType == 'llmModelSelect'"
              style="display:flex; align-items:center; flex:1; gap:4px;"
            >
              <v-combobox
                v-model="setting[optionName]"
                :label="option.description"
                :items="llmAvailableModels"
                variant="plain"
              density="compact"
              persistent-placeholder
                class="compact-input"
                hide-details="auto"
                style="flex:1;"
              />
              <v-btn
                icon
                size="small"
                variant="text"
                :loading="llmModelsFetching"
                @click="fetchLlmModels"
                title="Fetch models from endpoint"
              >
                <v-icon>mdi-refresh</v-icon>
              </v-btn>
            </div>

            <!-- interactive combo shortcut recorder -->
            <ShortcutInput
              v-else-if="option.optionType == 'shortcutBuilder'"
              v-model="setting[optionName]"
              :label="option.description"
            />

            <v-list-item-title v-else-if="option.optionType == 'button'" class="button-item">
              <v-icon size="20" :color="option.color" class="me-3">{{ option.icon }}</v-icon>
              {{ option.description }}
            </v-list-item-title>


            
            </v-lazy>
            <v-btn
              v-if="!isDefaultSetting(optionName)"
              icon="mdi-restore"
              size="x-small"
              variant="text"
              class="reset-button"
              :title="remainSettingDesc.Default"
              :aria-label="`${remainSettingDesc.Default}: ${option.description}`"
              @click.stop="updateSetting(optionName, defaultSettings[optionName])"
            />
          </div>

          </v-list-item>

          

        </v-tabs-window-item>

        
      </v-tabs-window>
    </div>
    </div>



      
    <v-snackbar
      v-model="llmFetchErrorShown"
      color="error"
      :timeout="4000"
      location="bottom"
    >
      {{ llmFetchError }}
    </v-snackbar>

    <!-- <v-fab
      :color="open ? '' : 'primary'"
      location="bottom end"
      size="large"
      icon
      app
      class="mr-8"
    >
      <v-icon>{{ open ? 'mdi-close' : 'mdi-dots-vertical' }}</v-icon>

      <v-speed-dial
        v-model="open"
        location="top center"
        transition="slide-y-reverse-transition"
        activator="parent"
      >
        <v-btn
          key="card"
          icon
          color="primary"
          @click="$router.push('/deck')"
          title="flashcard"
        >
          <v-icon>mdi-card-multiple</v-icon>
        </v-btn>

      </v-speed-dial>
    </v-fab> -->

    <!-- "What's New" window shown over the settings after an update (#donation).
         Closable; not a separate page. -->
    <v-dialog v-model="showWhatsNew" max-width="600" scrollable>
      <v-card>
        <v-card-title class="d-flex align-center">
          <span class="whats-new-title">🎉 {{ whatsNewTitle }}</span>
          <v-btn icon variant="text" aria-label="Close" @click="showWhatsNew = false">
            <v-icon>mdi-close</v-icon>
          </v-btn>
        </v-card-title>
        <v-card-text style="max-height: 50vh;">
          <div v-if="whatsNewLoading" class="text-medium-emphasis">Loading…</div>
          <pre
            v-else-if="whatsNewLog"
            style="white-space: pre-wrap; word-break: break-word; font-family: inherit; margin: 0;"
            >{{ whatsNewLog }}</pre>
          <div v-else>
            See the full change log on
            <a :href="whatsNewUrl" target="_blank" rel="noopener">GitHub</a>.
          </div>
        </v-card-text>
        <v-divider></v-divider>
        <v-card-actions class="d-flex flex-column pa-4">
          <div class="text-body-medium mb-2 text-center">
            This extension is free & open-source. Please consider supporting it 💚
          </div>
          <v-btn
            color="brown"
            variant="flat"
            prepend-icon="mdi-coffee-to-go"
            href="https://buymeacoffee.com/ttop324"
            target="_blank"
            rel="noopener"
          >
            {{ remainSettingDesc["Support_this_extension"] || "Buy me a coffee" }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

  </popupWindow>
</template>
<script>



import browser from "webextension-polyfill";
import * as i18n from "/src/util/i18n.js";
import _ from "lodash";
import TextUtil from "/src/util/text_util.js";
import SettingUtil from "/src/util/setting_util.js";
import {settingDict, llmProviderEndpoints} from "/src/util/setting_default.js";
import {
  langListOpposite,
  getLocalizedLangName,
} from "/src/util/lang.js";
import localLlm from "/src/translator/localLlm.js";
import ShortcutInput from "/src/components/shortcutInput.vue";
import { getReviewUrl } from "/src/util/review_util.js";
import { requestTranslate, requestTTSSingle } from "/src/util";

import { mapState } from "pinia";
import { useSettingStore } from "/src/stores/setting.js";
import { useAlertStore } from "/src/stores/alert.js";

function convertOptionI18n(option, isLangOption) {
  const uiLang = i18n.getUiLangCode();
  const specials = []; // Auto/None/Default rows keep their place at the top
  const langs = [];
  for (const [key, value] of Object.entries(option)) {
    // locale entries win (regular options and Auto/None/Default in language lists)
    const message = i18n.getMessage(key);
    if (message || !isLangOption) {
      specials.push([message || key, value]);
    } else {
      // language rows have no locale entry; localize via CLDR (Intl.DisplayNames),
      // falling back to the curated English name (keys use "_" for spaces)
      langs.push([
        getLocalizedLangName(value, key.replace(/_/g, " "), uiLang),
        value,
      ]);
    }
  }
  // language rows are alphabetical in English; keep them alphabetical in the UI language
  langs.sort((a, b) => a[0].localeCompare(b[0], uiLang));
  return Object.fromEntries(specials.concat(langs));
}

function isSettingEqual(setting1, setting2) {
  if (setting1 === setting2) return true;
  if (typeof setting1 !== typeof setting2) return false;
  if (Array.isArray(setting1)) {
    if (setting1.length !== setting2.length) return false;
    return setting1.every((item, i) => isSettingEqual(item, setting2[i]));
  }
  return false;
}

// load setting with i18 convert
var tabItems = Object.entries(settingDict).reduce((acc, [key, value]) => {
  const tab = value.settingTab.toUpperCase();
  if (tab === "REMAINS") return acc;
  if (!acc[tab]) acc[tab] = {};

  value.description =
    i18n.getMessage(value.i18nKey) || value.description || value.i18nKey;
  value.optionList = convertOptionI18n(value.optionList, value.langOptionList);
  acc[tab][key] = value;
  return acc;
}, {});

// convert tab name to i18n
var tabs = Object.keys(tabItems).reduce((acc, tab) => {
  if (tab === "REMAINS") return acc;
  acc[tab] = i18n.getMessage(tab);
  return acc;
}, {});
tabs["ABOUT"] = i18n.getMessage("About") || "About";

var remainSettingDesc = {
  appName: i18n.getMessage("Mouse_Tooltip_Translator"),
  Voice_for_: i18n.getMessage("Voice_for_"),
  Voice_speed_for_: i18n.getMessage("Voice_speed_for_"),
  Support_this_extension: i18n.getMessage("Support_this_extension"),
  Default: i18n.getMessage("Default"),
};

var langPriorityOptionList = [
  "translateSource",
  "translateTarget",
  "translateTarget2",
  "writingLanguage",
  "translateReverseTarget",
];

var toolbarIcons = {
  sidepanel: {
    title: i18n.getMessage("Side_Panel") || "Side Panel",
    icon: "mdi-dock-right",
    action: "openSidePanel",
  },
  coffee: {
    // donation button moved up to the toolbar for visibility (swapped with the
    // deck button, which moved to the About page)
    title: i18n.getMessage("Support_this_extension") || "Support",
    icon: "mdi-coffee-to-go",
    url: "https://buymeacoffee.com/ttop324",
  },
  saved: {
    title: i18n.getMessage("Saved_Words"),
    icon: "mdi-bookmark-multiple",
    path: "/saved",
    newTab: true, // open saved-words board in a full browser tab
  },

};

export default {
  name: "PopupView",
  components: { ShortcutInput },
  data() {
    return {
      currentTab: "MAIN",
      tabs,
      tabItems,
      remainSettingDesc,
      options: {
        mask: "!#XXXXXXXX",
        tokens: {
          X: { pattern: /[0-9a-fA-F]/ },
        },
      },
      currentPage: "main",
      toolbarIcons,
      aboutPageList: {
        howToUse: {
          name: i18n.getMessage("How_to_use") || "How to use",
          sub_name: i18n.getMessage("Check_how_to_use_this_extension") || "Check how to use this extension",
          url: "https://github.com/ttop32/MouseTooltipTranslator/blob/main/doc/intro.md#how-to-use",
          icon: "mdi-help-box",
          color: "green",
        },
        pdfViewer: {
          name: i18n.getMessage("PDF_Viewer") || "PDF Viewer",
          sub_name: i18n.getMessage("Translate_local_PDF_file") || "Translate local PDF file",
          url: browser.runtime.getURL("/pdfjs/web/viewer.html") + "?file=/pdf_demo.pdf",
          icon: "mdi-file-pdf-box",
          color: "red",
        },
        epub: {
          name: i18n.getMessage("Ebook_Reader") || "Ebook Reader",
          sub_name: i18n.getMessage("Translate_local_ebook_file") || "Translate local ebook file",
          url: browser.runtime.getURL("/foliate-js/reader.html"),
          icon: "mdi-book-open-blank-variant",
          color: "orange",
        },
        voicePanel: {
          name: i18n.getMessage("Voice_Panel") || "Voice Panel",
          sub_name: i18n.getMessage("Translate_Voice") || "Translate Voice",
          url: "/popup.html#/speech",
          icon: "mdi-microphone-message",
          color: "cyan",
          isPanelOpen: true,
        },
        deck: {
          name: i18n.getMessage("Flashcard") || "Flashcard",
          sub_name: i18n.getMessage("Flashcard_makes_cards_from_your_saved_words") || "Flashcards from your saved words",
          route: "/deck",
          icon: "mdi-card-multiple",
          color: "primary",
        },
        reviewPage: {
          name: i18n.getMessage("Review_Page") || "Review Page",
          sub_name: i18n.getMessage("Comment_on_this_extension") || "Comment on this extension",
          url: getReviewUrl(),
          icon: "mdi-message-draw",
          color: "primary",
        },
        sourceCode: {
          name: i18n.getMessage("Source_code") || "Source code",
          sub_name: i18n.getMessage("Check_source_code_in_github") || "Check source code in github",
          url: "https://github.com/ttop32/MouseTooltipTranslator",
          icon: "mdi-github",
          color: "black",
        },
        privacyPolicy: {
          name: i18n.getMessage("Privacy_Policy") || "Privacy Policy",
          sub_name: i18n.getMessage("User_privacy_policy") || "User privacy policy",
          url: "https://github.com/ttop32/MouseTooltipTranslator/blob/main/doc/privacy_policy.md",
          icon: "mdi-shield-account",
          color: "error",
        },
      },
      open: false,
      defaultSettings: {},
      llmAvailableModels: [],
      llmModelsFetching: false,
      llmFetchError: "",
      llmFetchErrorShown: false,
      // "What's New" dialog (shown after an update)
      searchText: null, // null while the search box is closed
      voiceLang: "", // language shown in the voice tab
      voiceLangs: [],
      pageState: null, // null when the popup is not over a web page
      showWhatsNew: false,
      whatsNewLoading: true,
      whatsNewLog: "",
      whatsNewTitle: "Mouse Tooltip Translator updated",
      whatsNewUrl:
        "https://github.com/ttop32/MouseTooltipTranslator/blob/main/doc/description.md#change-log",
    };
  },
  async mounted() {
    this.loadPageState();
    await this.addTtsVoiceTabOption();
    await this.addFontFamilyOption();
    await this.waitSettingLoad();
    this.defaultSettings = await SettingUtil.getDefaultDataAll();
    // restore the last-viewed options tab (#83)
    var lastTab = this.setting?.["lastSettingTab"];
    if (lastTab && this.tabs[lastTab]) {
      this.currentTab = lastTab;
    }
    // after an update the background opens this popup with ?whatsnew=1 → show the
    // closable change-log + donation dialog over the settings
    if (new URLSearchParams(location.search).get("whatsnew")) {
      this.openWhatsNew();
    }
  },
  computed: {
    ...mapState(useSettingStore, ["setting", "waitSettingLoad"]),
    ...mapState(useAlertStore, ["showPopup"]),
    navLayout() {
      return this.setting?.uiNavLayout || "sidebar";
    },
    searchQuery() {
      return (this.searchText || "").trim().toLowerCase();
    },
    // settings whose name, english name or choices contain every searched word
    searchResult() {
      const words = this.searchQuery.split(/\s+/);
      const isMatch = (...texts) => {
        const text = texts.join(" ").replace(/_/g, " ").toLowerCase();
        return words.every((word) => text.includes(word));
      };
      const byName = {};
      const byChoice = {};
      for (const [tabId, options] of Object.entries(this.tabItems)) {
        for (const [name, option] of Object.entries(options)) {
          if (option.optionType === "voiceLang") continue;
          if (
            isMatch(this.tabs[tabId], tabId, option.description, option.i18nKey, name)
          ) {
            byName[name] = option;
          } else if (isMatch(...Object.keys(option.optionList || {}))) {
            byChoice[name] = option;
          }
        }
      }
      return { ...byName, ...byChoice };
    },
    changedVoiceLangs() {
      return this.voiceLangs.filter(
        ({ value }) =>
          !this.isDefaultSetting("ttsVoice_" + value) ||
          !this.isDefaultSetting("ttsRate_" + value)
      );
    },
    settingWrapper() {
      return Object.assign({}, this.setting);
    },
  },
  watch: {
    // remember the last-viewed options tab so it reopens there next time (#83)
    currentTab(val) {
      this.searchText = null;
      if (this.setting && this.setting["lastSettingTab"] !== val) {
        this.setting["lastSettingTab"] = val;
      }
    },
    // once the "What's New" dialog is closed (button or click-outside), drop the
    // ?whatsnew=1 param so a refresh of this tab won't pop it up again
    showWhatsNew(val) {
      if (!val && new URLSearchParams(location.search).get("whatsnew")) {
        var url = new URL(location.href);
        url.searchParams.delete("whatsnew");
        history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
    },
    settingWrapper: {
      deep: true,
      handler(newSetting, oldSetting) {
        // use wrapper to detect new old comparable
        this.checkSettingLangPriority(newSetting, oldSetting);
        // UI language is applied at startup, so reload to re-localize (#76).
        // Small delay lets the setting persist before the reload.
        if (
          oldSetting?.uiLanguage !== undefined &&
          newSetting.uiLanguage !== oldSetting.uiLanguage
        ) {
          setTimeout(() => location.reload(), 400);
        }
      },
    },
  },

  methods: {
    // scroll the settings tab strip sideways with the mouse wheel so users
    // don't have to click the overflow arrow buttons (#344). The tab strip's
    // container natively scrolls horizontally; nudging its scrollLeft keeps
    // Vuetify's arrow state in sync via its own onScroll handler.
    onTabWheel(e) {
      var container = e.currentTarget.querySelector(".v-slide-group__container");
      if (!container || container.scrollWidth <= container.clientWidth) {
        return;
      }
      e.preventDefault();
      // plain wheels send deltaY, trackpads may send deltaX — use the larger
      var delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      container.scrollLeft += delta;
    },
    async openIcon(iconData) {
      if (iconData.action === "openSidePanel") {
        try {
          const tabs = await browser.tabs.query({
            active: true,
            currentWindow: true,
          });
          const winId = tabs?.[0]?.windowId;
          if (globalThis.chrome?.sidePanel?.open && winId != null) {
            await globalThis.chrome.sidePanel.open({ windowId: winId });
            window.close();
            return;
          }
        } catch (e) {}
        this.$router.push("/sidepanel");
        return;
      }
      if (iconData.url) {
        window.open(iconData.url); // external link (e.g. donation)
      } else if (iconData.newTab) {
        browser.tabs.create({
          url: browser.runtime.getURL("popup.html#" + iconData.path),
        });
      } else {
        this.$router.push(iconData.path);
      }
    },
    // the message goes to every frame, the top frame answers
    async sendToPage(message) {
      try {
        const [tab] = await browser.tabs.query({
          active: true,
          currentWindow: true,
        });
        return await browser.tabs.sendMessage(tab.id, message);
      } catch (e) {
        return null; // no content script there
      }
    },
    async loadPageState() {
      const state = await this.sendToPage({ type: "getPageState" });
      this.pageState = state?.isEnabled == null ? null : state;
    },
    async translatePage() {
      this.pageState = await this.sendToPage({ type: "translatePage" });
    },
    async toggleOnPage() {
      const enabled = !this.pageState.isEnabled;
      await this.sendToPage({ type: "toggleEnable", enabled });
      await this.loadPageState();
    },
    async getCurrentTabUrl() {
      const tabs1 = await browser.tabs.query({ active: true, currentWindow: true });
      const currentTab = tabs1[0];
      return /^https?:/.test(currentTab?.url)
        ? new URL(currentTab.url).hostname
        : "";
    },
    async excludeCurrentWebsiteOnclickFunc() {
      await this.appendCurrentWebsite("websiteExcludeList");
    },
    async includeWhitelistCurrentWebsiteOnclickFunc() {
      await this.appendCurrentWebsite("websiteWhiteList");
    },
    async appendCurrentWebsite(settingName) {
      const url = await this.getCurrentTabUrl();
      if (!url) {
        this.showPopup(
          i18n.getMessage("Current_Site_Unavailable_Title") || "Not a website",
          i18n.getMessage("Current_Site_Unavailable") ||
            "Open this menu from the toolbar icon while viewing the website."
        );
        return;
      }
      this.appendSettingOnSettingList(settingName, url);
    },
    async appendSettingOnSettingList(settingName, value) {
      if (this.setting[settingName].includes(value)) {
        return;
      }
      this.setting[settingName] = [...this.setting[settingName], value];
    },


    isToggle(option) {
      return (
        !option.optionType &&
        Object.values(option.optionList || {}).sort().join() === "false,true"
      );
    },
    isSearchableSelect(option) {
      const entries = Object.entries(option?.optionList || {});
      if (entries.length <= 10) return false;
      const numericCount = entries.filter(
        ([k, v]) =>
          /^-?\d+(\.\d+)?$/.test(String(k).trim()) ||
          /^-?\d+(\.\d+)?$/.test(String(v).trim())
      ).length;
      return numericCount / entries.length < 0.7;
    },
    getTabIcon(tabId) {
      const icons = {
        MAIN: "mdi-tune",
        KEYBOARD: "mdi-keyboard-outline",
        GRAPHIC: "mdi-palette-outline",
        VOICE: "mdi-volume-high",
        EXCLUDE: "mdi-filter-off-outline",
        ADVANCED: "mdi-cog-outline",
        SPEECH: "mdi-microphone-outline",
        BACKUP: "mdi-backup-restore",
        ABOUT: "mdi-information-outline",
      };
      return icons[tabId] || "mdi-dots-horizontal";
    },
    wrapTitleValueJson(inputList, optionName) {
      // convert {key:item}  as {title:key, value:item}
      var textValList = [];
      for (const [key2, val2] of Object.entries(inputList)) {
        textValList.push({
          title: key2,
          value: val2,
        });
      }
      //sort priority option
      textValList = this.sortLangOption(textValList, optionName);
      return textValList;
    },
    sortLangOption(textValList, optionName) {
      if (!langPriorityOptionList.includes(optionName)) {
        return textValList;
      }
      textValList.sort((i1, i2) => {
        var i1Priority = this.setting?.["langPriority"]?.[i1.value] || 0;
        var i2Priority = this.setting?.["langPriority"]?.[i2.value] || 0;
        return i2Priority - i1Priority;
      });
      return textValList;
    },
    checkSettingLangPriority(newSetting, oldSetting) {
      // explicit language-choice settings: the chosen language (value) scores +1
      for (var option of langPriorityOptionList) {
        if (
          newSetting[option] != oldSetting[option] &&
          oldSetting[option] != null
        ) {
          this.bumpLangPriority(newSetting[option]);
        }
      }
      // per-language voice / speed changes also score the language in the KEY,
      // so adjusting a language's TTS bumps it up the lists too
      for (var key of Object.keys(newSetting)) {
        if (
          (key.startsWith("ttsVoice_") || key.startsWith("ttsRate_")) &&
          oldSetting[key] != null &&
          newSetting[key] != oldSetting[key]
        ) {
          this.bumpLangPriority(key.replace(/^ttsVoice_|^ttsRate_/, ""));
        }
      }
    },
    bumpLangPriority(lang) {
      if (!lang || lang === "null") {
        return;
      }
      if (!this.setting["langPriority"]) {
        this.setting["langPriority"] = {};
      }
      this.setting["langPriority"][lang] =
        (this.setting["langPriority"][lang] || 0) + 1;
    },
    // show the change-log + donation dialog, pulling the log from the repo so it
    // stays current without a rebuild
    async openWhatsNew() {
      this.showWhatsNew = true;
      this.whatsNewLoading = true;
      try {
        const res = await fetch(
          "https://raw.githubusercontent.com/ttop32/MouseTooltipTranslator/main/doc/description.md"
        );
        var log = this.extractChangeLog(await res.text());
        this.whatsNewLog = await this.translateChangeLog(log);
      } catch (e) {
        this.whatsNewLog = "";
      } finally {
        this.whatsNewLoading = false;
      }
    },
    // auto-translate the (English) change log into the user's "Translate Into" language
    async translateChangeLog(log) {
      var targetLang = this.setting?.["translateTarget"];
      if (!log || !targetLang || targetLang == "en") {
        return log;
      }
      try {
        var res = await requestTranslate(log, "en", targetLang, targetLang);
        return res?.isBroken || !res?.targetText ? log : res.targetText;
      } catch (e) {
        return log;
      }
    },
    extractChangeLog(md) {
      const start = md.indexOf("# Change Log");
      if (start < 0) return "";
      let section = md.slice(start + "# Change Log".length);
      const next = section.search(/\n#\s/);
      if (next >= 0) section = section.slice(0, next);
      // keep only the latest few versions (top-level "- " entries)
      const out = [];
      let versionCount = 0;
      for (const line of section.split("\n")) {
        if (/^- /.test(line)) {
          versionCount += 1;
          if (versionCount > 4) break;
        }
        out.push(line);
      }
      return out.join("\n").trim();
    },
    // fill the Tooltip Font Family dropdown from the browser's installed fonts
    // (chrome.fontSettings); Firefox lacks the API so fall back to common fonts. (#86)
    async addFontFamilyOption() {
      var fonts = {};
      fonts[i18n.getMessage("Default") || "Default"] = "";
      // CSS generic families (always supported by the browser)
      [
        "sans-serif", "serif", "monospace", "cursive", "fantasy", "system-ui",
      ].forEach((g) => (fonts[g] = g));
      // common cross-platform fonts as a baseline, grouped by script so non-Latin
      // languages are covered too (mainly for Firefox / when a font isn't in the
      // system list). On Chrome getFontList() below adds every installed font.
      [
        // Latin / general
        "Arial", "Helvetica", "Verdana", "Tahoma", "Trebuchet MS", "Segoe UI",
        "Roboto", "Open Sans", "Lato", "Calibri", "Cambria", "Georgia",
        "Garamond", "Palatino Linotype", "Times New Roman", "Courier New",
        "Consolas", "Lucida Console", "Comic Sans MS", "Impact",
        "Noto Sans", "Noto Serif",
        // Korean
        "Malgun Gothic", "Nanum Gothic", "Noto Sans KR", "Batang", "Gulim", "Dotum",
        // Japanese
        "Yu Gothic", "Meiryo", "MS Gothic", "MS Mincho", "Noto Sans JP", "Hiragino Sans",
        // Chinese (Simplified / Traditional)
        "Microsoft YaHei", "SimSun", "SimHei", "Microsoft JhengHei",
        "Noto Sans SC", "Noto Sans TC", "PingFang SC",
        // Arabic / Persian
        "Vazirmatn", "Cairo", "Amiri", "Noto Naskh Arabic", "Noto Sans Arabic",
        "Geeza Pro", "Arabic Typesetting",
        // Hebrew
        "Noto Sans Hebrew", "David", "Arial Hebrew",
        // Thai
        "Noto Sans Thai", "Leelawadee UI", "Angsana New",
        // Indic — Nirmala UI covers many of these on Windows; Noto per-script for the rest
        "Nirmala UI",
        "Noto Sans Devanagari", "Mangal", // Hindi / Marathi
        "Noto Sans Bengali", "Vrinda", // Bengali
        "Noto Sans Gujarati", "Shruti", // Gujarati
        "Noto Sans Tamil", "Latha", // Tamil
        "Noto Sans Telugu", "Gautami", // Telugu
        "Noto Sans Kannada", "Tunga", // Kannada
        "Noto Sans Malayalam", "Kartika", // Malayalam
        // Amharic (Ethiopic)
        "Noto Sans Ethiopic", "Nyala", "Abyssinica SIL",
        // Greek
        "Noto Sans Greek",
        // Cyrillic
        "PT Sans", "PT Serif",
      ].forEach((n) => (fonts[n] = n));
      // every font the browser/system actually has (Chrome/Edge)
      try {
        var list = await chrome.fontSettings.getFontList();
        for (var f of list) {
          fonts[f.displayName || f.fontId] = f.fontId;
        }
      } catch (e) {
        // Firefox lacks chrome.fontSettings — the baseline above still applies
      }
      if (this.tabItems?.["GRAPHIC"]?.["tooltipFontFamily"]) {
        this.tabItems["GRAPHIC"]["tooltipFontFamily"].optionList = fonts;
      }
      if (this.tabItems?.["GRAPHIC"]?.["uiFontFamily"]) {
        this.tabItems["GRAPHIC"]["uiFontFamily"].optionList = fonts;
      }
    },
    async addTtsVoiceTabOption() {
      var voiceTabOption = {};
      await this.waitSettingLoad(); // need langPriority to sort the list (#334)
      var availableVoiceList = await SettingUtil.getAllVoiceList();
      // per-language read-aloud speed list; "Default" (label) keeps the global
      // rate, stored as the value "default" (#195, #210)
      var rateOptionList = {
        [i18n.getMessage("Default") || "Default"]: "default",
        ...TextUtil.getJsonFromList([
          "0.25", "0.5", "0.75", "1.0",
          "1.25", "1.5", "1.75", "2.0", "2.5", "3.0",
        ]),
      };

      // order the per-language voice rows by langPriority so frequently used
      // languages (your translate source/target) appear at the top (#334)
      var langKeys = Object.keys(langListOpposite)
        .filter((key) => key in availableVoiceList)
        .sort(
          (a, b) =>
            (this.setting?.["langPriority"]?.[b] || 0) -
            (this.setting?.["langPriority"]?.[a] || 0)
        );

      // one language at a time, a hundred rows were too many to scroll
      voiceTabOption["voiceLang"] = {
        description: i18n.getMessage("Voice_language") || "Voice language",
        optionType: "voiceLang",
      };
      this.voiceLangs = langKeys.map((value) => ({
        value,
        title: getLocalizedLangName(
          value,
          langListOpposite[value],
          i18n.getUiLangCode()
        ),
      }));
      const targetLang = this.setting["translateTarget"];
      this.voiceLang = langKeys.includes(targetLang) ? targetLang : langKeys[0];

      for (const key of langKeys) {
        const visibleWhen = () => this.searchQuery || this.voiceLang === key;
        var voiceOptionList = TextUtil.getJsonFromList(availableVoiceList[key]);
        var localizedLangName = getLocalizedLangName(
          key,
          langListOpposite[key],
          i18n.getUiLangCode()
        );
        voiceTabOption["ttsVoice_" + key] = {
          description:
            this.remainSettingDesc["Voice_for_"] + localizedLangName,
          optionList: voiceOptionList,
          i18nKey: "Voice for " + langListOpposite[key], // english name for the search
          visibleWhen,
        };
        // speed dropdown for this language, right after its voice dropdown
        voiceTabOption["ttsRate_" + key] = {
          description:
            this.remainSettingDesc["Voice_speed_for_"] + localizedLangName,
          optionList: rateOptionList,
          i18nKey: "Voice speed for " + langListOpposite[key],
          visibleWhen,
        };
        // show "default" instead of a blank dropdown; "default" = follow the main
        // voice speed (tts/index.js treats "default" like the global rate)
        if (this.setting["ttsRate_" + key] == null) {
          this.setting["ttsRate_" + key] = "default";
        }
      }

      //add voice option
      this.tabItems["VOICE"] = Object.assign(
        this.tabItems["VOICE"],
        voiceTabOption
      );
    },
    openTab(tabId) {
      this.currentTab = tabId;
      this.searchText = null;
    },
    // the language says its own name
    playVoiceSample() {
      const lang = this.voiceLang;
      const name = new Intl.DisplayNames([lang], { type: "language" }).of(lang);
      requestTTSSingle(name, lang);
    },
    runOption(option) {
      if (option.onClickFuncName) {
        this[option.onClickFuncName]();
      } else {
        option.onClick?.();
      }
    },
    isDefaultSetting(optionName) {
      // defaults load a moment after the settings
      if (!Object.keys(this.defaultSettings).length) return true;
      var def = this.defaultSettings[optionName];
      // per-language speed defaults to "default" (follow main speed), so don't
      // flag it as modified / show a reset icon when it's at "default"
      if (def === undefined && optionName.startsWith("ttsRate_")) {
        def = "default";
      }
      return isSettingEqual(this.setting[optionName], def);
    },
    async fetchLlmModels() {
      const endpoint = this.setting["llmApiEndpoint"];
      if (!endpoint) {
        this.showLlmFetchError("API endpoint is empty");
        return;
      }
      this.llmModelsFetching = true;
      try {
        this.llmAvailableModels = await localLlm.getModels(
          endpoint, this.setting["llmApiKey"], this.setting.llmProvider
        );
        if (!this.llmAvailableModels.length) {
          this.showLlmFetchError("No models returned by endpoint");
        }
      } catch (e) {
        console.error("Failed to fetch LLM models:", e);
        this.showLlmFetchError(e?.message || String(e));
      } finally {
        this.llmModelsFetching = false;
      }
    },
    showLlmFetchError(msg) {
      this.llmFetchError = `Failed to fetch LLM models: ${msg}`;
      this.llmFetchErrorShown = true;
    },
    updateSetting(optionName, value) {
      if (value == null) {
        value = "default";
      }
      if (optionName === "llmProvider") {
        this.applyLlmProviderPreset(value, this.setting.llmProvider);
      }
      this.setting[optionName] = value;
    },
    // an imported or synced provider already comes with its endpoint, key and model
    applyLlmProviderPreset(provider, prevProvider) {
      if (!provider || !prevProvider || provider === prevProvider) return;

      const savedMap = { ...(this.setting.llmProviderSettings || {}) };
      savedMap[prevProvider] = {
        apiEndpoint: this.setting.llmApiEndpoint || "",
        apiKey: this.setting.llmApiKey || "",
        model: this.setting.llmModel || "",
      };
      this.setting.llmProviderSettings = savedMap;

      const restored = savedMap[provider];
      if (restored) {
        this.setting.llmApiEndpoint = restored.apiEndpoint || "";
        this.setting.llmApiKey = restored.apiKey || "";
        this.setting.llmModel = restored.model || "";
      } else {
        const endpoint = llmProviderEndpoints[provider];
        this.setting.llmApiEndpoint = provider === "custom" ? "" : (endpoint || "");
        this.setting.llmApiKey = "";
        this.setting.llmModel = "";
      }
      this.llmAvailableModels = [];
    },
  },
};
</script>
<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  height: 100vh;
}
.settings-header {
  flex: none;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.settings-search {
  flex: none;
}
.page-actions {
  display: flex;
  flex: none;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.main-layout-shell {
  display: flex;
  flex: 1;
  min-height: 0;
}
.main-layout-shell .scroll-container {
  flex: 1;
  min-width: 0;
  height: auto;
}
.about-tab-content {
  padding: 12px;
}

.custom-tabs :deep(.v-tab) {
  font-size: 0.75rem;
  min-width: 0;
  padding: 0 8px;
}

/* tab names are stored in capitals */
.nav-label {
  max-width: 100%;
  overflow-wrap: anywhere;
}
.nav-label,
.custom-tabs :deep(.v-btn__content) {
  display: inline-block;
  text-transform: lowercase;
}
.nav-label::first-letter,
.custom-tabs :deep(.v-btn__content)::first-letter {
  text-transform: uppercase;
}

.compact-list-item {
  min-height: 0 !important;
  padding: 0 !important;
}
.compact-list-item + .compact-list-item {
  border-top: 1px solid rgba(var(--v-border-color), 0.08);
}
.setting-item {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px 6px 14px;
  border-inline-start: 3px solid transparent;
}
.setting-item.modified {
  border-inline-start-color: rgb(var(--v-theme-primary));
}
.setting-item:focus-within {
  box-shadow: inset 0 0 0 2px rgb(var(--v-theme-primary));
}
.compact-mode .setting-item {
  padding-top: 0;
  padding-bottom: 0;
}
.setting-field {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}
.setting-field :deep(.v-label) {
  font-size: 0.8rem !important;
}
.setting-field :deep(.v-field-label--floating) {
  --v-field-label-scale: 1;
  top: 0;
  transform: none;
}
.setting-field :deep(.v-field__input) {
  min-height: 40px;
  padding-top: 18px;
  padding-bottom: 0;
  font-size: 0.875rem;
}
.compact-mode .setting-field :deep(.v-field__input) {
  min-height: 36px;
  padding-top: 16px;
}
.setting-field :deep(.v-messages__message) {
  line-height: 1.4;
  hyphens: none;
}
.setting-field :deep(.v-field__append-inner) {
  align-items: center;
  padding-top: 0;
}
.setting-switch :deep(.v-switch__track) {
  width: 38px;
  min-width: 38px;
  height: 22px;
}
.setting-switch :deep(.v-switch__thumb) {
  width: 16px;
  height: 16px;
  background: #fff;
  transform: none;
}
.setting-switch :deep(.v-selection-control--dirty .v-switch__track) {
  opacity: 1;
}
.v-theme--dark .setting-switch :deep(.v-selection-control--dirty .v-switch__thumb) {
  background: #121212;
}
.setting-switch :deep(.v-selection-control) {
  flex-direction: row-reverse;
  justify-content: space-between;
}
.setting-switch :deep(.v-label) {
  flex: 1;
  padding-inline-start: 0;
  font-size: 0.875rem !important;
  opacity: 1;
}
.reset-button {
  flex: none;
  opacity: 0.6;
}
.reset-button:hover {
  opacity: 1;
}

.color-swatch {
  width: 28px;
  height: 28px;
  margin: 4px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.4);
  border-radius: 6px;
  background:
    linear-gradient(var(--swatch), var(--swatch)),
    repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 10px 10px;
}
.whats-new-title {
  flex: 1;
  min-width: 0;
  font-size: 1rem;
  line-height: 1.4;
  white-space: normal;
}

.button-item {
  display: flex;
  align-items: center;
  font-size: 0.875rem;
  cursor: pointer;
}

.wrap-nav-bar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: 4px;
  padding: 8px 10px;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.wrap-nav-pill,
.sidebar-nav-item {
  display: inline-flex;
  align-items: center;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.wrap-nav-pill {
  padding: 5px 9px;
  font-size: 0.75rem;
}
.sidebar-nav-rail {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 2px;
  width: 76px;
  padding: 8px 6px;
  overflow-y: auto;
  border-inline-end: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.sidebar-nav-item {
  flex-direction: column;
  gap: 3px;
  padding: 8px 2px;
  font-size: 0.68rem;
  line-height: 1.15;
  text-align: center;
}
.wrap-nav-pill:hover,
.sidebar-nav-item:hover {
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.wrap-nav-pill.active,
.sidebar-nav-item.active {
  background: rgba(var(--v-theme-primary), 0.16);
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
}
.v-theme--light .wrap-nav-pill.active,
.v-theme--light .sidebar-nav-item.active {
  color: #1558b0;
}
</style>
