<template>
  <div class="scroller" :style="speechAllTextStyle">
    <div class="scroller-content" id="scrollerContent">
      <div v-if="noticeText" :style="speechSourceTextStyle">
        {{ noticeText }}
      </div>
      <div
        v-for="translatedData in speechTextList"
        :key="translatedData.sourceText"
        :style="speechBlockStyle"
      >
        <div
          v-if="isSourceTextShow"
          :dir="translatedData.mainDir"
          :style="speechSourceTextStyle"
        >
          {{ translatedData.mainText }}
        </div>
        <div
          v-if="isTargetTextShow"
          :dir="translatedData.subDir"
          :style="speechTargetTextStyle"
        >
          {{ translatedData.subText }}
        </div>
      </div>
    </div>
  </div>
</template>
<script>
import _ from "lodash";
import * as speech from "/src/speech";
import SettingUtil from "/src/util/setting_util.js";
import { getRtlDir } from "/src/util/lang.js";
import * as i18n from "/src/util/i18n.js";
var browser;
try {
  browser = require("webextension-polyfill");
} catch (error) {}

export default {
  name: "SpeechView",
  data() {
    return {
      speechTextList: [],
      setting: {},

      isSourceTextShow: true,
      isTargetTextShow: true,
      speechAllTextStyle: "",
      speechBlockStyle: "",
      speechSourceTextStyle: "",
      speechTargetTextStyle: "",

      translateTimeDelay: 1400,
      errorText: "",
      isSpeechBlocked: false,
      isUnmounted: false,
      retryCount: 0,
    };
  },
  computed: {
    noticeText() {
      return (
        this.errorText ||
        (this.speechTextList.length == 0
          ? i18n.getMessage("Speak_into_the_microphone_to_see_the_translation") ||
            "Speak into the microphone to see the translation"
          : "")
      );
    },
  },
  async mounted() {
    this.setting = await SettingUtil.loadSetting(() => {
      this.initSpeechConfig();
      speech.stopSpeechRecognition();
    });
    this.checkMicrophone();
    this.loadSpeechEngine();
    this.initSpeechConfig();
    speech.startSpeechRecognition();
    window.addEventListener("focus", this.retryBlockedSpeech);
  },
  beforeUnmount() {
    this.isUnmounted = true;
    window.removeEventListener("focus", this.retryBlockedSpeech);
    speech.stopSpeechRecognition();
  },

  methods: {
    loadSpeechEngine() {
      var isSupported = speech.initSpeechRecognition(
        this.handleSpeechText,
        this.handleFinish,
        this.handleSpeechError
      );
      if (!isSupported) {
        this.errorText =
          i18n.getMessage("Speech_recognition_is_not_supported_in_this_browser") ||
          "Speech recognition is not supported in this browser";
      }
    },

    initSpeechConfig() {
      this.initSpeechLang();
      this.initSpeechViewStyle();
    },

    initSpeechViewStyle() {
      this.initIsSourceTextShow();
      this.initIsTargetTextShow();
      this.initSpeechAllTextStyle();
      this.initSpeechBlockStyle();
      this.initSpeechSourceTextStyle();
      this.initSpeechTargetTextStyle();
    },

    initIsSourceTextShow() {
      this.isSourceTextShow =
        this.setting["voicePanelTextTarget"].includes("source");
    },
    initIsTargetTextShow() {
      this.isTargetTextShow =
        this.setting["voicePanelTextTarget"].includes("target");
    },
    initSpeechAllTextStyle() {
      this.speechAllTextStyle = `
        text-align: ${this.setting["voicePanelTextAlign"]};
        background-color: ${this.setting["voicePanelBackgroundColor"]};
      `;
    },
    initSpeechBlockStyle() {
      this.speechBlockStyle = `
        padding: ${this.setting["voicePanelPadding"]}px 0 0 0;
      `;
    },
    initSpeechSourceTextStyle() {
      this.speechSourceTextStyle = `
        font-size: ${this.setting["voicePanelSourceFontSize"]}px;
        color: ${this.setting["voicePanelSourceFontColor"]};
        text-shadow: 0 0 2px ${this.setting["voicePanelSourceBorderColor"]};
      `;
    },
    initSpeechTargetTextStyle() {
      this.speechTargetTextStyle = `
        font-size: ${this.setting["voicePanelTargetFontSize"]}px;
        color: ${this.setting["voicePanelTargetFontColor"]};
        text-shadow: 0 0 2px ${this.setting["voicePanelTargetBorderColor"]};
      `;
    },

    async checkMicrophone() {
      try {
        var stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
      } catch (error) {
        this.handleMicrophoneError(error);
      }
    },
    handleMicrophoneError(error) {
      var errorText = error.toString();
      if (errorText.includes("Permission denied")) {
        this.warnNoPermission();
      } else if (errorText.includes("Requested device not found")) {
        this.warnNoDevice();
      }
      console.log(error);
    },
    warnNoPermission() {
      alert(`Mouse tooltip translator requires permission for microphone.
This page will be redirected to the permission page after confirm.`);
      this.openAudioPermissionPage();
    },

    openAudioPermissionPage() {
      this.openPage(`chrome://settings/content/microphone`);
    },
    openPage(url) {
      browser?.tabs.create({ url });
    },

    async requestTranslate(word, sourceLang, targetLang, reverseLang) {
      return await this.sendMessage({
        type: "translate",
        data: {
          text: word,
          sourceLang,
          targetLang,
          reverseLang,
        },
      });
    },
    async sendMessage(message) {
      try {
        return await browser.runtime.sendMessage(message);
      } catch (e) {
        console.log(e);
      }
      return {};
    },

    warnNoDevice() {
      alert(`There is no microphone.
Check any microphone is correctly connected`);
    },

    initSpeechLang() {
      speech.setSpeechRecognitionLang(
        this.setting["speechRecognitionLanguage"]
      );
    },
    handleFinish() {
      if (this.isSpeechBlocked || this.isUnmounted) {
        return;
      }
      // restart if fin
      setTimeout(
        () => {
          if (!this.isUnmounted) {
            speech.startSpeechRecognition();
          }
        },
        this.retryCount
          ? Math.min(30000, 1000 * 2 ** this.retryCount)
          : 0
      );
    },
    handleSpeechError(error) {
      if (
        ["not-allowed", "service-not-allowed", "audio-capture"].includes(error)
      ) {
        this.isSpeechBlocked = true;
        this.errorText =
          i18n.getMessage("Allow_the_microphone_for_this_page_and_come_back") ||
          "Allow the microphone for this page and come back";
      } else if (error == "aborted") {
        this.retryCount++;
      } else if (error == "network") {
        this.retryCount++;
        this.errorText =
          i18n.getMessage("Speech_recognition_service_is_unreachable") ||
          "Speech recognition service is unreachable";
      }
    },
    // the permission is granted on another page
    retryBlockedSpeech() {
      if (!this.isSpeechBlocked) {
        return;
      }
      this.isSpeechBlocked = false;
      this.errorText = "";
      speech.startSpeechRecognition();
    },
    async handleSpeechText(text, isFinal) {
      this.retryCount = 0;
      this.errorText = "";
      var timestamp = Date.now();
      var currentIndex = this.addNewTextBox();
      this.setSourceText(text, currentIndex, isFinal);
      this.updateSubText(text, currentIndex, timestamp, isFinal);
    },
    async updateSubText(text, index, timestamp, isFinal) {
      var currentSpeechItem = this.speechTextList[index];
      clearTimeout(currentSpeechItem["timerId"]);
      var remainTime =
        currentSpeechItem["requestTime"] + this.translateTimeDelay - Date.now();
      if (remainTime > 0 && !isFinal) {
        currentSpeechItem["timerId"] = setTimeout(
          () => this.updateSubText(text, index, Date.now(), false),
          remainTime
        );
        return;
      }
      currentSpeechItem["requestTime"] = Date.now();

      var { targetText } = (await this.translate(text)) || {};

      if (!targetText || timestamp < currentSpeechItem["timestamp"]) {
        return;
      }

      this.speechTextList[index]["timestamp"] = timestamp;
      this.speechTextList[index]["subText"] = targetText;
    },

    addNewTextBox() {
      var mainDir = getRtlDir(this.setting["speechRecognitionLanguage"]);
      var subDir = getRtlDir(this.getPanelTargetLang());
      if (
        this.speechTextList.length == 0 ||
        this.speechTextList[this.speechTextList.length - 1].isFinal
      ) {
        this.speechTextList.push({
          mainText: "",
          subText: "...",
          mainDir,
          subDir,
          isFinal: false,
          timestamp: 0,
          requestTime: 0,
          timerId: null,
        });
      }
      return this.speechTextList.length - 1;
    },
    setSourceText(text, index, isFinal = false) {
      this.speechTextList[index]["mainText"] = text;
      this.speechTextList[index]["isFinal"] = isFinal;
    },

    getPanelTargetLang() {
      return this.setting["voicePanelTranslateLanguage"] == "default"
        ? this.setting["translateTarget"]
        : this.setting["voicePanelTranslateLanguage"];
    },
    async translate(text) {
      return await this.requestTranslate(
        text,
        this.setting["translateSource"],
        this.getPanelTargetLang()
      );
    },
  },
};
</script>
<style>
html,
body {
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Roboto", "Oxygen",
    "Ubuntu", "Cantarell", "Fira Sans", "Droid Sans", "Helvetica Neue",
    sans-serif;
}

.scroller {
  overflow: auto;
  height: 100vh;
  display: flex;
  flex-direction: column-reverse;
  overflow-anchor: auto !important; /*  See https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-anchor */
}

.scroller .scroller-content {
  transform: translateZ(
    0
  ); /* fixes a bug in Safari iOS where the scroller doesn't update */
}
</style>
