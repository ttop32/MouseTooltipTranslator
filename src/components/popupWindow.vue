<template>
  <v-app id="appWindow">
    <slot />

    <alertPopup></alertPopup>
  </v-app>
</template>
<script>
import { useSettingStore } from "/src/stores/setting.js";
import { mapState } from "pinia";

export default {
  name: "PopupWindow",

  async created() {
    await this.loadSetting();
    this.applyUiFont();
  },
  async mounted() {
    // this.settingStore = useSettingStore();
    // await     this.settingStore.loadSetting();
    // this.settingStore.$subscribe((mutation, state) => {
    //   this.settingStore.saveSetting();
    // });
  },
  computed: {
    ...mapState(useSettingStore, ["setting", "loadSetting", "saveSetting"]),
  },
  watch: {
    setting: {
      deep: true,
      handler() {
        this.saveSetting();
        this.applyUiFont();
      },
    },
  },
  methods: {
    applyUiFont() {
      const font = this.setting?.uiFontFamily || "";
      const root = document.documentElement;
      if (!font) {
        root.style.removeProperty("--mtt-ui-font");
        root.classList.remove("mtt-custom-ui-font");
        return;
      }
      const generics = new Set([
        "sans-serif",
        "serif",
        "monospace",
        "cursive",
        "fantasy",
        "system-ui",
      ]);
      const quoted = generics.has(font.toLowerCase())
        ? font
        : `"${font.replace(/"/g, '\"')}"`;
      root.style.setProperty("--mtt-ui-font", `${quoted}, Roboto, sans-serif`);
      root.classList.add("mtt-custom-ui-font");
    },
  },
};
</script>
<style>
/* for pop up from popup button */
@media only screen and (max-width: 400px) {
  body {
    width: 392px;
    height: 600px;
    margin: 0;
  }
}
/* for new tab pop up */
@media only screen and (min-width: 400px) {
  body {
    min-width: 380px;
    min-height: 600px;
    margin: 0;
    background-color: rgba(255, 240, 240, 0.1);
  }

  #appWindow {
    margin: auto;
    max-width: 800px;
    box-shadow: rgba(149, 157, 165, 0.2) 0px 8px 24px;
  }
}

.scroll-container {
  height: calc(100vh - 112px);
  flex-direction: column;
  overflow-y: auto;
  padding-top: 0 !important;
}
.v-input .v-label {
  font-size: 16px !important;
}

body.mtt-sidepanel {
  width: 100% !important;
  min-width: 100% !important;
  height: 100vh !important;
  margin: 0 !important;
}
body.mtt-sidepanel #appWindow {
  max-width: 100% !important;
  width: 100% !important;
  min-height: 100vh !important;
  box-shadow: none !important;
}

html.mtt-custom-ui-font,
html.mtt-custom-ui-font body,
html.mtt-custom-ui-font #appWindow,
html.mtt-custom-ui-font .v-application,
html.mtt-custom-ui-font .v-application *:not(.v-icon):not(.mdi):not([class*="mdi-"]),
html.mtt-custom-ui-font .v-overlay-container,
html.mtt-custom-ui-font .v-overlay-container *:not(.v-icon):not(.mdi):not([class*="mdi-"]),
html.mtt-custom-ui-font .v-field__input,
html.mtt-custom-ui-font .v-textarea textarea,
html.mtt-custom-ui-font .sidepanel-result,
html.mtt-custom-ui-font input,
html.mtt-custom-ui-font textarea,
html.mtt-custom-ui-font button {
  font-family: var(--mtt-ui-font) !important;
}
html.mtt-custom-ui-font .v-icon,
html.mtt-custom-ui-font .mdi,
html.mtt-custom-ui-font [class*="mdi-"]::before {
  font-family: "Material Design Icons" !important;
}
</style>
