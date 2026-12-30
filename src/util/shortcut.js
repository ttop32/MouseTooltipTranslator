// Shortcut combo parser, matcher, and formatter supporting both legacy single
// key codes (e.g. "F2", "ShiftLeft", "ControlLeft", "AltRight") and modifier
// combinations (e.g. "Ctrl+Shift+T", "Alt+O", "Ctrl+Alt+S").

const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

export function isModifierCode(code) {
  return MODIFIER_CODES.has(code);
}

export function isComboShortcut(binding) {
  return typeof binding === "string" && binding.includes("+");
}

// Normalize a KeyboardEvent.code to a compact key token for combo strings.
export function codeToToken(code) {
  if (!code) return "";
  if (code.startsWith("Key") && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith("Digit") && code.length === 6) {
    return code.slice(5);
  }
  return code;
}

// Convert a KeyboardEvent into a storable shortcut string.
// Returns null if the user only pressed a bare modifier while building a combo
// unless allowBareModifier is true.
export function eventToShortcut(e, allowBareModifier = false) {
  const code = e.code;
  if (!code) return null;

  const hasModifier = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
  if (isModifierCode(code)) {
    return allowBareModifier ? code : null;
  }

  if (!hasModifier) {
    return code;
  }

  const parts = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Meta");
  parts.push(codeToToken(code));
  return parts.join("+");
}

// Match a stored shortcut binding (single key code OR combo like "Ctrl+Shift+O")
// against a live KeyboardEvent.
export function matchShortcutEvent(binding, e) {
  if (!binding || binding === "null" || binding === "always") {
    return false;
  }
  if (!isComboShortcut(binding)) {
    return e.code === binding;
  }

  const parts = binding.split("+").map((p) => p.trim());
  const mainKey = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1).map((m) => m.toLowerCase()));

  const needCtrl = mods.has("ctrl") || mods.has("control");
  const needAlt = mods.has("alt");
  const needShift = mods.has("shift");
  const needMeta = mods.has("meta") || mods.has("cmd") || mods.has("command");

  if (
    Boolean(e.ctrlKey) !== needCtrl ||
    Boolean(e.altKey) !== needAlt ||
    Boolean(e.shiftKey) !== needShift ||
    Boolean(e.metaKey) !== needMeta
  ) {
    return false;
  }

  const token = codeToToken(e.code);
  return (
    token.toLowerCase() === mainKey.toLowerCase() ||
    e.code.toLowerCase() === mainKey.toLowerCase()
  );
}

// Human-readable label for UI display.
export function formatShortcutLabel(binding) {
  if (!binding || binding === "null") return "None";
  if (binding === "always") return "Always";
  if (isComboShortcut(binding)) {
    return binding
      .split("+")
      .map((part) => part.trim())
      .join(" + ");
  }
  const friendlyMap = {
    ControlLeft: "Ctrl Left",
    ControlRight: "Ctrl Right",
    AltLeft: "Alt Left",
    AltRight: "Alt Right",
    ShiftLeft: "Shift Left",
    ShiftRight: "Shift Right",
    MetaLeft: "Meta Left",
    MetaRight: "Meta Right",
    ClickLeft: "Click Left",
    ClickMiddle: "Click Middle",
    ClickRight: "Click Right",
  };
  return friendlyMap[binding] || codeToToken(binding);
}
