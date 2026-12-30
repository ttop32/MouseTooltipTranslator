import { defineStore } from "pinia";

export const useAlertStore = defineStore("alert", {
  state: () => {
    return {
      setting: "title",
      description: "description",
      isShowed: false,
      confirmText: "",
      onConfirm: null,
    };
  },

  actions: {
    showPopup(title, description) {
      this.title = title;
      this.description = description;
      this.isShowed = true;
    },
    showPopupData(data) {
      this.showPopup(data.title, data.description);
    },
    // ask before running onConfirm
    showConfirm({ title, description, confirmText, onConfirm }) {
      this.showPopup(title, description);
      this.confirmText = confirmText;
      this.onConfirm = onConfirm;
    },
    confirmPopup() {
      var onConfirm = this.onConfirm;
      this.hidePopup();
      onConfirm?.();
    },
    hidePopup() {
      this.confirmText = "";
      this.onConfirm = null;
      this.title = "";
      this.description = "";
      this.isShowed = false;
    },
  },
});
