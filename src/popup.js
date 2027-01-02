"use strict";

//interact user setting,
// handle save setting
//use popup.vue file

import "/src/util/polyfill.js"; // first, before vuetify runs
// load vue and component
import { createApp } from "vue";
import App from "/src/App.vue";
import router from "/src/router";
// import PopupWindow from "/src/components/popupWindow.vue";

//pinia
import { createPinia } from "pinia";

// vuetify main
import "vuetify/styles";
import { createVuetify } from "vuetify";
import * as components from "vuetify/components";
import * as directives from "vuetify/directives";
import "typeface-roboto/index.css"; //font for vuetify
import "@mdi/font/css/materialdesignicons.css"; // Ensure you are using css-loader
import "vuetify/dist/vuetify.min.css"; //vuetify css
// input mask
import { vMaska } from "maska/vue";

import SettingUtil from "/src/util/setting_util.js";
import * as i18n from "/src/util/i18n.js";
import browser from "webextension-polyfill";

var lang = SettingUtil.getDefaultLang();
var messages = {};
messages[lang] = { open: "Open", close: "Close" };

const prefersDarkTheme = window?.matchMedia?.("(prefers-color-scheme: dark)")?.matches;

const vuetify = createVuetify({
  components,
  directives,
  locale: {
    locale: lang,
    fallback: "en",
    messages,
  },
  theme: {
    defaultTheme: prefersDarkTheme ? "dark" : "light", // Set theme based on OS preference
    themes: {
      dark: {
        colors: {
          primary: "#7CB3F5",
          secondary: "#BDBDBD",
        },
      },
      light: {
        colors: {
          primary: "#1A73E8",
          secondary: "#424242",
        },
      },
    },
    options: {
      customProperties: true,
    },
  },
});

// load the chosen UI language (#76) before mounting so the first render is
// already localized, then build the app
(async () => {
  try {
    const setting = await SettingUtil.loadSetting();
    await i18n.loadUiLanguage(setting["uiLanguage"]);
    if (setting["uiLanguage"] && setting["uiLanguage"] !== "auto") {
      vuetify.locale.current.value = SettingUtil.parseLocaleLang(setting["uiLanguage"]);
    }
  } catch (e) {
    console.log(e);
  }

  const app = createApp(App);
  // global i18n helper: {{ $t("Saved_Words") }} -> localized message (key fallback)
  app.config.globalProperties.$t = i18n.t;
  app
    .directive("maska", vMaska)
    .use(vuetify)
    .use(createPinia())
    .use(router)
    // .component("popupWindow", PopupWindow)
    .mount("#app");

  if (
    window.location.pathname.endsWith("sidepanel.html") &&
    (!window.location.hash || window.location.hash === "#/")
  ) {
    router.replace("/sidepanel");
  }
})();
