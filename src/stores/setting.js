import { defineStore, acceptHMRUpdate } from "pinia";
import { isProxy, toRaw, ref, watch, reactive } from "vue";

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

// export const useSettingStore = defineStore("setting", async () => {
//   // state
//   var setting = reactive(await SettingUtil.loadSetting());
//   var isLoaded = ref(false);

//   // action
//   var loadSetting = async () => {
//     // setting = await SettingUtil.loadSetting();
//     isLoaded = true;
//   };

//   var saveSetting = () => {
//     console.log("saveSetting2222222222222222222222");
//     console.log(setting);
//     toRaw(setting).save();
//     console.log("saveSetting");
//   };
//   var waitSettingLoad = async () => {
//     await util.waitUntilForever(() => isLoaded);
//   };

//   // watch
//   // watch(cartIsEmpty, () => {
//   //   if (cartIsEmpty.value === true) {
//   //     fetchItems();
//   //   }
//   // });

//   return { setting, isLoaded, loadSetting, saveSetting, waitSettingLoad };
// });
