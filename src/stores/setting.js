import { defineStore } from "pinia";
import { toRaw } from "vue";

// import { useUserStore } from "./user";
import * as util from "/src/util";
import SettingUtil from "/src/util/setting_util.js";

var loading = null;

export const useSettingStore = defineStore("setting", {
  state: () => {
    return {
      setting: {},
      isLoaded: false,
    };
  },
  actions: {
    // one live instance for every page: it follows storage changes by itself
    async loadSetting() {
      loading ??= SettingUtil.loadSetting().catch((error) => {
        loading = null;
        throw error;
      });
      var setting = await loading;
      if (this.isLoaded) {
        return;
      }
      this.setting = setting;
      setting.bindReactive(this.setting);
      this.isLoaded = true;
    },
    saveSetting() {
      toRaw(this.setting).save();
    },
    async waitSettingLoad() {
      await util.waitUntilForever(() => this.isLoaded);
    },
  },
});
