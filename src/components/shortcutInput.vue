<template>
  <div class="shortcut-builder-row">
    <v-text-field
      :model-value="recording ? 'Press keys (Esc cancels)' : displayLabel"
      :label="label"
      readonly
      variant="plain"
      density="compact"
      persistent-placeholder
      class="compact-input"
      hide-details="auto"
      :color="recording ? 'primary' : undefined"
      :focused="recording"
      @click="startRecording"
      @keydown="onKeyDown"
      @blur="stopRecording"
    >
      <template #append-inner>
        <v-btn
          v-if="!recording"
          size="x-small"
          variant="text"
          class="mr-1"
          @click.stop="startRecording"
          title="Record shortcut"
        >
          <v-icon size="14">mdi-keyboard-outline</v-icon>
        </v-btn>
        <v-btn
          v-else
          size="x-small"
          variant="flat"
          color="error"
          class="mr-1"
          @click.stop="stopRecording"
          title="Cancel recording"
        >
          <v-icon size="14">mdi-stop</v-icon>
        </v-btn>
        <v-btn
          v-if="modelValue && modelValue !== 'null'"
          size="x-small"
          variant="text"
          @click.stop="clearShortcut"
          title="Clear shortcut"
        >
          <v-icon size="14">mdi-close</v-icon>
        </v-btn>
      </template>
    </v-text-field>
  </div>
</template>

<script>
import {
  eventToShortcut,
  formatShortcutLabel,
  isComboShortcut,
  isModifierCode,
} from "/src/util/shortcut.js";
import { isCharKey } from "/src/util";

export default {
  name: "ShortcutInput",
  props: {
    modelValue: {
      type: String,
      default: "null",
    },
    label: {
      type: String,
      default: "",
    },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      recording: false,
      pendingModifier: null,
      modifierTimer: null,
    };
  },
  computed: {
    displayLabel() {
      return formatShortcutLabel(this.modelValue);
    },
  },
  beforeUnmount() {
    clearTimeout(this.modifierTimer);
  },
  methods: {
    startRecording() {
      this.recording = true;
      this.pendingModifier = null;
      clearTimeout(this.modifierTimer);
    },
    stopRecording() {
      this.recording = false;
      this.pendingModifier = null;
      clearTimeout(this.modifierTimer);
    },
    clearShortcut() {
      this.stopRecording();
      this.$emit("update:modelValue", "null");
    },
    onKeyDown(e) {
      if (!this.recording) {
        if (e.code === "Enter" || e.code === "Space") {
          e.preventDefault();
          this.startRecording();
        }
        return;
      }
      // leave Tab to keyboard navigation
      if (e.code === "Tab") {
        this.stopRecording();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === "Escape") {
        this.stopRecording();
        return;
      }
      if (
        (e.code === "Backspace" || e.code === "Delete") &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        !e.metaKey
      ) {
        this.clearShortcut();
        return;
      }

      clearTimeout(this.modifierTimer);

      // If user presses a modifier alone, wait briefly to see if they follow up
      // with another key (combo like Ctrl+Shift+T); otherwise allow bare modifier.
      if (isModifierCode(e.code)) {
        const modCode = e.code;
        this.pendingModifier = modCode;
        this.modifierTimer = setTimeout(() => {
          if (this.recording && this.pendingModifier === modCode) {
            this.$emit("update:modelValue", modCode);
            this.stopRecording();
          }
        }, 650);
        return;
      }

      const shortcut = eventToShortcut(e, false);
      // a bare typing key never fires, so keep waiting for a usable one
      if (shortcut && (isComboShortcut(shortcut) || !isCharKey(shortcut))) {
        this.$emit("update:modelValue", shortcut);
        this.stopRecording();
      }
    },
  },
};
</script>

<style scoped>
.shortcut-builder-row {
  flex: 1;
}
</style>
