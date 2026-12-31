import _ from "lodash";
import TextUtil from "/src/util/text_util.js";
import { langList, ocrLangList, listenLangList } from "/src/util/lang.js";
import _util from "/src/util/lodash_util.js";
var browser;
try {
  browser = require("webextension-polyfill");
} catch (error) {}

var langListWithAuto = TextUtil.concatJson({ Auto: "auto" }, langList); //copy lang and add auto
var langListWithNone = TextUtil.concatJson({ None: "null" }, langList); //copy lang and add none
var langListWithDefault = TextUtil.concatJson({ Default: "default" }, langList); //copy lang

var ocrEngineList = {
  Tesseract: "tesseract",
  PaddleOCR: "paddle",
};

var toggleList = {
  On: "true",
  Off: "false",
};

var keyList = {
  None: "null",
  Ctrl_Left: "ControlLeft",
  Ctrl_Right: "ControlRight",
  Alt_Left: "AltLeft",
  Alt_Right: "AltRight",
  Shift_Left: "ShiftLeft",
  Shift_Right: "ShiftRight",
  Meta_Left: "MetaLeft",
  Meta_Right: "MetaRight",
  Click_Left: "ClickLeft",
  Click_Middle: "ClickMiddle",
  Click_Right: "ClickRight",
  F2: "F2",
  F8: "F8",
  F9: "F9",
};

var translatorList = {
  google: "google",
  bing: "bing",
  "LLM - OpenAI / Claude / Gemini / Local (Experimental)": "localLlm",
  "deepl (Experimental)": "deepl",
  "yandex (Experimental)": "yandex",
  "baidu (Experimental)": "baidu",
  "papago (Experimental)": "papago",
  "browser API (Experimental)": "browserAPI",
  "googleWebImage (Experimental)": "googleWebImage",
  "googleGTX (Experimental)": "googleGTX",
  "googleWeb (Experimental)": "googleWeb",
  "googleV2 (Experimental)": "googleV2",
  // "duckduckgo (Experimental)": "duckduckgo", // hidden: duck.ai added x-vqd-hash-1 challenge requiring page-context JS execution (impossible from MV3 service worker). deedy5/duckai and gpt4free DDG provider both archived/deprecated. Code retained for reference.
  // "chatgpt (Experimental)": "chatgpt", // hidden: chatgpt.com requires Turnstile/PoW challenges we cannot solve from MV3 service worker. Code retained for reference.
  // "lingva (Experimental)": "lingva",
  // "libreTranslate (Experimental)": "libreTranslate",
  // "myMemory (Experimental)": "myMemory",
  // "watson (Experimental)": "watson",
  // "pixabay (Experimental)": "pixabay",
  // "unsplash (Experimental)": "unsplash",
};

export var llmProviderEndpoints = {
  custom: "",
  openai: "https://api.openai.com/v1",
  claude: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  grok: "https://api.x.ai/v1",
  groq: "https://api.groq.com/openai/v1",
  deepseek: "https://api.deepseek.com",
  mistral: "https://api.mistral.ai/v1",
  kimi: "https://api.moonshot.ai/v1",
  zai: "https://api.z.ai/api/paas/v4",
  openrouter: "https://openrouter.ai/api/v1",
  atlascloud: "https://api.atlascloud.ai/v1",
  martllm: "https://api.martllm.com/v1",
  voight: "https://gateway.voight.xyz/v1",
  llmhub: "https://api.llmhub.com.cn/v1",
  bf16: "https://api.bf16.ai/v1",
  aiapinetwork: "https://api.aiapi.network/v1",
  ollama: "http://localhost:11434/v1",
  lmstudio: "http://localhost:1234/v1",
  rapidmlx: "http://localhost:8000/v1",
};

var llmProviderList = {
  Custom: "custom",
  "OpenAI (ChatGPT)": "openai",
  "Claude (Anthropic)": "claude",
  "Gemini (Google, free tier available)": "gemini",
  "Grok (xAI)": "grok",
  "Groq (free, fast Llama)": "groq",
  DeepSeek: "deepseek",
  "Mistral AI": "mistral",
  "Kimi (Moonshot AI)": "kimi",
  "GLM (Z.ai)": "zai",
  "OpenRouter (free models with :free suffix)": "openrouter",
  "Atlas Cloud (OpenAI-compatible gateway)": "atlascloud",
  "MartLLM (OpenAI-compatible gateway)": "martllm",
  "Voight (OpenAI-compatible gateway)": "voight",
  "LLM Hub (OpenAI-compatible gateway)": "llmhub",
  "BF16.ai (OpenAI-compatible gateway)": "bf16",
  "AI API (aiapi.network)": "aiapinetwork",
  "Ollama (local)": "ollama",
  "LM Studio (local)": "lmstudio",
  "Rapid-MLX (local, Apple Silicon)": "rapidmlx",
};

var translateActionList = {
  Select: "select",
  Mouseover: "mouseover",
  Mouseover_n_Select: "mouseoverselect",
};

var tooltipFontSizeList = _util.getRangeOption(6, 41, 2, 0);
var tooltipWidth = _util.getRangeOption(100, 1001, 100, 0);
var voiceVolumeList = _util.getRangeOption(0, 1.1, 0.1, 1);
var voiceRateList = _util.getRangeOption(0.5, 2.1, 0.1, 1);
var voiceRepeatList = _util.getRangeOption(1, 11);
var tooltipBackgroundBlurList = _util.getRangeOption(0, 21);
var distanceList = _util.getRangeOption(0, 41);
var tooltipIntervalTimeList = _util.getRangeOption(0.1, 2.1, 0.1, 1);
var tooltipDisappearList = _util.getRangeOption(0, 501, 50, 0);
var mouseoverIntervalList = _util.getRangeOption(0, 1001, 50, 0);

var tooltipPositionList = {
  Follow: "follow",
  Fixed: "fixed",
  Top_Right: "topright",
};
var tooltipPlacementList = {
  Above: "top",
  Below: "bottom",
};
var ebookThemeList = {
  Auto: "auto",
  Light: "light",
  Dark: "dark",
};
var tooltipAnimationList = {
  None: "",
  Fade: "fade",
  Scale: "scale",
  Shift_away: "shift-away",
  Shift_toward: "shift-toward",
  Perspective: "perspective",
};

var detectTypeList = {
  Word: "word",
  Sentence: "sentence",
  Container: "container",
};

var keyListWithAlways = _.cloneDeep(keyList); //copy lang and add auto
keyListWithAlways["Always"] = "always";

var keyListWithAlwaysSelect = _.cloneDeep(keyList); //copy lang and add auto
keyListWithAlwaysSelect["Select"] = "select";
keyListWithAlwaysSelect["Always"] = "always";

var voiceTargetList = {
  Source_Text: "source",
  Translated_Text: "target",
  Source_n_Translated: "sourcetarget",
  Translated_n_Source: "targetsource",
};

var subtitleTypeList = {
  Dual_Subtitle: "dualsub",
  Target_Single_Subtitle: "targetsinglesub",
  Source_Single_Subtitle: "sourcesinglesub",
  None: "null",
};

var textAlignList = {
  Center: "center",
  Left: "left",
  Right: "right",
  Justify: "justify",
};

var dictionarySourceList = {
  Translator: "translator",
  Wiktionary: "wiktionary",
};

var websiteFilterModeList = {
  Both: "auto", // exclude list blocks; a non-empty whitelist also restricts (legacy)
  Blacklist: "blacklist", // only the exclude list applies (run everywhere else)
  Whitelist: "whitelist", // only the whitelist applies (run nowhere else)
};

// UI language picker (#76). Keys are endonyms (shown as-is); values are the
// _locales directory names. "auto" follows the browser language.
var uiLanguageList = {
  Auto: "auto",
  English: "en",
  "English (UK)": "en_GB",
  "English (US)": "en_US",
  "English (Australia)": "en_AU",
  العربية: "ar",
  አማርኛ: "am",
  Български: "bg",
  বাংলা: "bn",
  Català: "ca",
  Čeština: "cs",
  Dansk: "da",
  Deutsch: "de",
  Ελληνικά: "el",
  Español: "es",
  "Español (Latinoamérica)": "es_419",
  Eesti: "et",
  فارسی: "fa",
  Suomi: "fi",
  Filipino: "fil",
  Français: "fr",
  ગુજરાતી: "gu",
  עברית: "he",
  हिन्दी: "hi",
  Hrvatski: "hr",
  Magyar: "hu",
  "Bahasa Indonesia": "id",
  Italiano: "it",
  日本語: "ja",
  ಕನ್ನಡ: "kn",
  한국어: "ko",
  Lietuvių: "lt",
  Latviešu: "lv",
  മലയാളം: "ml",
  मराठी: "mr",
  "Bahasa Melayu": "ms",
  Nederlands: "nl",
  Norsk: "no",
  Polski: "pl",
  "Português (Brasil)": "pt_BR",
  "Português (Portugal)": "pt_PT",
  Română: "ro",
  Русский: "ru",
  Slovenčina: "sk",
  Slovenščina: "sl",
  Српски: "sr",
  Svenska: "sv",
  Kiswahili: "sw",
  தமிழ்: "ta",
  తెలుగు: "te",
  ไทย: "th",
  Türkçe: "tr",
  Українська: "uk",
  "Tiếng Việt": "vi",
  "中文(简体)": "zh_CN",
  "中文(繁體)": "zh_TW",
};

var speechTextTargetList = {
  Source: "source",
  Translated: "target",
  Source_n_Translated: "sourcetarget",
};

var defaultDict = {
  Default: "default",
};

var voiceRateListWithDefault = TextUtil.concatJson(defaultDict, voiceRateList);

var uiNavLayoutList = {
  Wrap_Pills: "wrap",
  Vertical_Sidebar: "sidebar",
  Classic_Tabs: "tabs",
};

var pageTranslateModeList = {
  Bilingual: "bilingual",
  Replace: "replace",
};

export var settingDict = {
  // main

  translateSource: {
    default: "auto",
    i18nKey: "Translate_From",
    optionList: langListWithAuto,
    langOptionList: true,
    settingTab: "main",
  },
  translateTarget: {
    default: "en",
    i18nKey: "Translate_Into",
    optionList: langList,
    langOptionList: true,
    settingTab: "main",
  },
  translateTarget2: {
    default: "null",
    i18nKey: "Translate_Into_2",
    optionList: langListWithNone,
    langOptionList: true,
    settingTab: "main",
  },
  translatorVendor: {
    default: "google",
    i18nKey: "Translator_Engine",
    optionList: translatorList,
    settingTab: "main",
  },
  llmProvider: {
    default: "custom",
    i18nKey: "LLM_Provider",
    optionList: llmProviderList,
    settingTab: "main",
    visibleWhen: (setting) => setting?.translatorVendor === "localLlm",
  },
  llmApiEndpoint: {
    default: "",
    i18nKey: "LLM_Api_Endpoint",
    optionList: {},
    optionType: "textField",
    inputType: "url",
    placeholder: "http://localhost:11434/v1",
    settingTab: "main",
    visibleWhen: (setting) => setting?.translatorVendor === "localLlm",
    readonlyWhen: (setting) =>
      setting?.llmProvider && setting.llmProvider !== "custom",
    hintWhen: (setting) =>
      setting?.llmProvider === "ollama"
        ? browser.i18n.getMessage("LLM_Ollama_Origins_Hint")
        : "",
  },
  llmApiKey: {
    default: "",
    i18nKey: "LLM_Api_Key",
    optionList: {},
    optionType: "textField",
    inputType: "password",
    placeholder: "sk-...",
    settingTab: "main",
    visibleWhen: (setting) => setting?.translatorVendor === "localLlm",
  },
  llmModel: {
    default: "",
    i18nKey: "LLM_Model",
    optionList: {},
    optionType: "llmModelSelect",
    settingTab: "main",
    visibleWhen: (setting) => setting?.translatorVendor === "localLlm",
  },
  llmProviderSettings: {
    default: {},
    i18nKey: "LLM_Provider_Settings",
    optionList: [],
    settingTab: "remains",
  },
  translateWhen: {
    default: "mouseoverselect",
    i18nKey: "Translate_When",
    optionList: translateActionList,
    settingTab: "main",
  },
  pageTranslateMode: {
    default: "bilingual",
    i18nKey: "Page_Translate_Mode",
    optionList: pageTranslateModeList,
    settingTab: "main",
  },
  tooltipStickyBox: {
    default: "false",
    i18nKey: "Pin_Tooltip_With_Actions",
    optionList: toggleList,
    settingTab: "main",
  },
  mouseoverTextType: {
    default: "sentence",
    i18nKey: "Mouseover_Text_Type",
    optionList: detectTypeList,
    settingTab: "main",
  },
  writingLanguage: {
    default: "en",
    i18nKey: "Writing_Language",
    optionList: langList,
    langOptionList: true,
    settingTab: "main",
  },
  ocrLang: {
    default: "jpn_vert",
    i18nKey: "OCR_Language",
    optionList: ocrLangList,
    langOptionList: true,
    settingTab: "main",
  },
  ocrEngine: {
    default: "tesseract",
    i18nKey: "OCR_Engine",
    description: "OCR Engine",
    optionList: ocrEngineList,
    settingTab: "main",
  },
  translateReverseTarget: {
    default: "null",
    i18nKey: "Reverse_Translate_Language",
    optionList: langListWithNone,
    langOptionList: true,
    settingTab: "main",
  },
  detectSubtitle: {
    default: "dualsub",
    i18nKey: "Detect_Subtitle",
    optionList: subtitleTypeList,
    settingTab: "main",
  },

  // keyboard
  showTooltipWhen: {
    default: "always",
    i18nKey: "Show_Tooltip_When",
    optionList: keyListWithAlways,
    settingTab: "keyboard",
  },
  TTSWhen: {
    default: "ControlLeft",
    i18nKey: "Voice_When",
    optionList: keyListWithAlwaysSelect,
    settingTab: "keyboard",
  },
  keyDownTranslateWriting: {
    default: "AltRight",
    i18nKey: "Translate_Writing_When",
    optionList: keyList,
    settingTab: "keyboard",
      optionType: "shortcutBuilder",
  },
  ignoreAltGr: {
    // On: AltGr (right Alt on international layouts, delivered as Ctrl+AltRight
    // with getModifierState("AltGraph")) is treated as plain typing so it never
    // fires the AltRight-bound shortcut while typing @ € { } [ ] \ | ~ ... (#352).
    // Off (default): AltGr behaves like a normal key so Right Alt still works as a
    // trigger, since on many layouts AltGr is never actually used to type (#355).
    default: "false",
    i18nKey: "Ignore_AltGr_Modifier",
    optionList: toggleList,
    settingTab: "keyboard",
  },
  keyDownAutoReader: {
    default: "F2",
    i18nKey: "Auto_Reader_When",
    optionList: keyList,
    settingTab: "keyboard",
      optionType: "shortcutBuilder",
  },
  keyDownTranslatePage: {
    default: "null",
    i18nKey: "Translate_Page_When",
    optionList: keyList,
    settingTab: "keyboard",
      optionType: "shortcutBuilder",
  },
  keyDownOCR: {
    default: "ShiftLeft",
    i18nKey: "OCR_When",
    optionList: keyListWithAlways,
    settingTab: "keyboard",
  },
  keyDownRegionOCR: {
    default: "Ctrl+Shift+O",
    i18nKey: "Region_OCR_When",
    optionList: keyList,
    optionType: "shortcutBuilder",
    settingTab: "keyboard",
  },
  keySpeechRecognition: {
    default: "ControlRight",
    i18nKey: "Speech_Recognition_When",
    optionList: keyList,
    settingTab: "keyboard",
      optionType: "shortcutBuilder",
  },
  keyHoldMouseoverTextType: {
    default: "F8",
    i18nKey: "Mouseover_Text_Type_Key_Hold",
    optionList: keyList,
    settingTab: "keyboard",
  },
  keySecondaryLang: {
    default: "null",
    i18nKey: "Secondary_Language_When",
    optionList: keyList,
    settingTab: "keyboard",
  },
  swapKeyToggleMode: {
    // On: the mouseover-text-type swap key and secondary-language key act as a
    // press-to-toggle (stays switched until pressed again) instead of hold (#321).
    default: "false",
    i18nKey: "Swap_Key_Toggle_Mode",
    optionList: toggleList,
    settingTab: "keyboard",
  },
  keyToggleEnable: {
    // press to turn the mouseover/select tooltip + TTS on/off for the session (#126)
    default: "null",
    i18nKey: "Toggle_Extension_When",
    optionList: keyList,
    settingTab: "keyboard",
      optionType: "shortcutBuilder",
  },
  keyTTSPause: {
    // press to pause TTS and press again to resume from where it left off (#124)
    default: "null",
    i18nKey: "TTS_Pause_Resume_When",
    optionList: keyList,
    settingTab: "keyboard",
      optionType: "shortcutBuilder",
  },
  // voice
  voiceVolume: {
    default: "1.0",
    i18nKey: "Voice_Volume",
    optionList: voiceVolumeList,
    settingTab: "voice",
  },
  voiceRate: {
    default: "1.0",
    i18nKey: "Voice_Speed",
    optionList: voiceRateList,
    settingTab: "voice",
  },
  voiceTarget: {
    default: "source",
    i18nKey: "Voice_Target",
    optionList: voiceTargetList,
    settingTab: "voice",
  },
  showAutoReaderTranslation: {
    default: "true",
    i18nKey: "Popup_in_Auto_Read",
    description: "Popup in Auto Read",
    optionList: toggleList,
    settingTab: "voice",
  },
  voiceRepeat: {
    default: "1",
    i18nKey: "Voice_Repeat",
    optionList: voiceRepeatList,
    settingTab: "voice",
  },
  voiceSkipParenthesis: {
    default: "true",
    i18nKey: "Skip_Text_in_Parentheses_When_Reading",
    optionList: toggleList,
    settingTab: "voice",
  },
  useNeuralTts: {
    default: "false",
    i18nKey: "Use_Neural_TTS",
    optionList: toggleList,
    settingTab: "voice",
  },
  neuralTtsEndpoint: {
    default: "http://localhost:8880/v1",
    i18nKey: "Neural_TTS_Endpoint",
    optionList: {},
    optionType: "textField",
    inputType: "url",
    placeholder: "http://localhost:8880/v1 or https://api.openai.com/v1",
    settingTab: "voice",
    visibleWhen: (setting) => setting?.useNeuralTts === "true",
  },
  neuralTtsApiKey: {
    default: "",
    i18nKey: "Neural_TTS_Api_Key",
    optionList: {},
    optionType: "textField",
    inputType: "password",
    placeholder: "Optional for local Kokoro, required for OpenAI",
    settingTab: "voice",
    visibleWhen: (setting) => setting?.useNeuralTts === "true",
  },
  neuralTtsModel: {
    default: "kokoro",
    i18nKey: "Neural_TTS_Model",
    optionList: {},
    optionType: "textField",
    placeholder: "kokoro or tts-1",
    settingTab: "voice",
    visibleWhen: (setting) => setting?.useNeuralTts === "true",
  },
  neuralTtsVoice: {
    default: "af_heart",
    i18nKey: "Neural_TTS_Voice",
    optionList: {},
    optionType: "textField",
    placeholder: "af_heart, af_bella, alloy, nova",
    settingTab: "voice",
    visibleWhen: (setting) => setting?.useNeuralTts === "true",
  },

  // graphic
  tooltipFontSize: {
    default: "18",
    i18nKey: "Tooltip_Font_Size",
    optionList: tooltipFontSizeList,
    settingTab: "graphic",
  },
  tooltipFontFamily: {
    // custom tooltip font, prepended to the default stack. The dropdown is filled
    // at runtime from chrome.fontSettings.getFontList() (system fonts); "" = default.
    // fontSelect renders each option in its own typeface for preview. (#86)
    default: "",
    i18nKey: "Tooltip_Font_Family",
    optionList: { Default: "" },
    optionType: "fontSelect",
    settingTab: "graphic",
  },
  uiFontFamily: {
    default: "",
    i18nKey: "UI_Font_Family",
    optionList: { Default: "" },
    optionType: "fontSelect",
    settingTab: "graphic",
  },
  uiNavLayout: {
    default: "sidebar",
    i18nKey: "UI_Navigation_Layout",
    optionList: uiNavLayoutList,
    settingTab: "graphic",
  },
  subtitleBackground: {
    // On (default): dual-subtitle text gets a translucent blurred backdrop for
    // readability (#187). Off: transparent, text-shadow only (#205).
    default: "true",
    i18nKey: "Subtitle_Background",
    optionList: toggleList,
    settingTab: "graphic",
  },
  tooltipWidth: {
    default: "200",
    i18nKey: "Tooltip_Width",
    optionList: tooltipWidth,
    settingTab: "graphic",
  },
  tooltipDistance: {
    default: "20",
    i18nKey: "Tooltip_Distance",
    optionList: distanceList,
    settingTab: "graphic",
  },
  tooltipAnimation: {
    default: "fade",
    i18nKey: "Tooltip_Animation",
    optionList: tooltipAnimationList,
    settingTab: "graphic",
  },
  tooltipDisappearDuration: {
    default: "250",
    i18nKey: "Tooltip_Disappear_Duration",
    optionList: tooltipDisappearList,
    settingTab: "graphic",
  },
  tooltipPosition: {
    default: "follow",
    i18nKey: "Tooltip_Position",
    optionList: tooltipPositionList,
    settingTab: "graphic",
  },
  tooltipPlacement: {
    // Whether the tooltip opens above (default) or below the cursor/text. Lets the
    // popup sit under the text instead of covering the line above (user request).
    // Ignored in Top Right mode, which is always pinned to the corner.
    default: "top",
    i18nKey: "Tooltip_Placement",
    optionList: tooltipPlacementList,
    settingTab: "graphic",
  },
  tooltipTextAlign: {
    default: "center",
    i18nKey: "Tooltip_Text_Align",
    optionList: textAlignList,
    settingTab: "graphic",
  },
  tooltipBackgroundBlur: {
    default: "6",
    i18nKey: "Tooltip_Background_Blur",
    optionList: tooltipBackgroundBlurList,
    settingTab: "graphic",
  },
  mouseoverHighlightText: {
    default: "false",
    i18nKey: "Mouseover_Highlight_Text",
    optionList: toggleList,
    settingTab: "graphic",
  },
  tooltipFontColor: {
    default: "#ffffffff",
    i18nKey: "Tooltip_Font_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "graphic",
  },
  tooltipBackgroundColor: {
    default: "#00000080",
    i18nKey: "Tooltip_Background_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "graphic",
  },
  tooltipBorderColor: {
    default: "#ffffff00",
    i18nKey: "Tooltip_Border_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "graphic",
  },
  mouseoverTextHighlightColor: {
    default: "#21dc6d40",
    i18nKey: "Mouseover_Text_Highlight_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "graphic",
  },
  ebookTheme: {
    // forces the local ebook reader's page color scheme so a book's own
    // background doesn't make the auto dark theme unreadable (#201)
    default: "auto",
    i18nKey: "Ebook_Theme",
    optionList: ebookThemeList,
    settingTab: "graphic",
  },
  compactMode: {
    default: "false",
    i18nKey: "Setting_Compact_mode",
    optionList: toggleList,
    settingTab: "graphic",
  },


  // exclude
  langExcludeList: {
    default: [],
    i18nKey: "Exclude_Language",
    optionList: langList,
    langOptionList: true,
    optionType: "multipleSelect",
    settingTab: "exclude",
  },
  websiteFilterMode: {
    default: "auto",
    i18nKey: "Website_Filter_Mode",
    optionList: websiteFilterModeList,
    settingTab: "exclude",
  },
  websiteExcludeList: {
    default: ["*.example.com"],
    i18nKey: "Exclude_Website",
    optionList: "",
    optionType: "comboBox",
    settingTab: "exclude",
  },
  websiteWhiteList: {
    default: [],
    i18nKey: "Whitelist_Website",
    optionList: "",
    optionType: "comboBox",
    settingTab: "exclude",
  },
  // per-site translate target: "site=lang" entries (e.g. "github.com=ko") make
  // matching pages translate into that language instead of the global target (#262)
  websiteTargetLangList: {
    default: [],
    i18nKey: "Website_Target_Language",
    optionList: "",
    optionType: "comboBox",
    settingTab: "exclude",
  },
  websiteExcludeBtn: {
    i18nKey: "Block_Current_Site",
    optionList: [],
    settingTab: "exclude",
    optionType: "button",
    icon: "mdi-web-cancel",
    color: "red",
    onClick: () => {},
    onClickFuncName: "excludeCurrentWebsiteOnclickFunc",
  },
  websiteWhitelistBtn: {
    i18nKey: "Allow_Current_Site",
    optionList: [],
    settingTab: "exclude",
    optionType: "button",
    icon: "mdi-web-check",
    color: "green",
    onClick: () => {},
    onClickFuncName: "includeWhitelistCurrentWebsiteOnclickFunc",
  },

  // advanced

  uiLanguage: {
    default: "auto",
    i18nKey: "UI_Language",
    optionList: uiLanguageList,
    settingTab: "advanced",
  },
  detectPDF: {
    default: "true",
    i18nKey: "Detect_PDF",
    optionList: toggleList,
    settingTab: "advanced",
  },
  mouseoverTextType2: {
    default: "sentence",
    i18nKey: "Mouseover_Text_Type_2",
    optionList: detectTypeList,
    settingTab: "advanced",
  },
  mouseoverPauseSubtitle: {
    default: "true",
    i18nKey: "Mouseover_Pause_Subtitle",
    optionList: toggleList,
    settingTab: "advanced",
  },
  mouseoverWhileWriting: {
    default: "false",
    i18nKey: "Show_Tooltip_While_Typing",
    optionList: toggleList,
    settingTab: "advanced",
  },
  tooltipInfoSourceText: {
    default: "false",
    i18nKey: "Tooltip_Info_Source_Text",
    optionList: toggleList,
    settingTab: "advanced",
  },
  translateExcludeRegex: {
    // detected text matching this regex is not translated (no tooltip). (#36)
    default: "",
    i18nKey: "Translate_Exclude_Regex",
    optionList: {},
    optionType: "textField",
    placeholder: "e.g. ^[0-9.,]+$|https?://",
    settingTab: "advanced",
  },
  ttsReplaceList: {
    // one rule per line, "from=>to"; empty "to" silences the text. Applied to
    // the text before it is read aloud (#369)
    default: "",
    i18nKey: "TTS_Replace_List",
    optionList: {},
    optionType: "textField",
    placeholder: "e.g. *=> (one rule per line: from=>to)",
    settingTab: "voice",
  },
  tooltipInfoSourceLanguage: {
    default: "false",
    i18nKey: "Tooltip_Info_Source_Language",
    optionList: toggleList,
    settingTab: "advanced",
  },
  tooltipInfoTransliteration: {
    default: "false",
    i18nKey: "Tooltip_Info_Transliteration",
    optionList: toggleList,
    settingTab: "advanced",
  },
  tooltipWordDictionary: {
    default: "true",
    i18nKey: "Tooltip_Word_Dictionary",
    optionList: toggleList,
    settingTab: "advanced",
  },
  tooltipWordDictionarySource: {
    default: "translator",
    i18nKey: "Tooltip_Word_Dictionary_Source",
    optionList: dictionarySourceList,
    settingTab: "advanced",
  },
  fallbackTranslatorEngine: {
    default: "true",
    i18nKey: "Fallback_Translator_Engine",
    optionList: toggleList,
    settingTab: "advanced",
  },

  // speech
  speechRecognitionLanguage: {
    default: "en-US",
    i18nKey: "Speech_Recognition_Language",
    optionList: listenLangList,
    langOptionList: true,
    settingTab: "speech",
  },

  voicePanelTranslateLanguage: {
    default: "default",
    i18nKey: "Voice_Panel_Translate_Language",
    optionList: langListWithDefault,
    langOptionList: true,
    settingTab: "speech",
  },
  voicePanelTextTarget: {
    default: "sourcetarget",
    i18nKey: "Voice_Panel_Text_Target",
    optionList: speechTextTargetList,
    settingTab: "speech",
  },
  voicePanelPadding: {
    default: "20",
    i18nKey: "Voice_Panel_Padding",
    optionList: distanceList,
    settingTab: "speech",
  },
  voicePanelTextAlign: {
    default: "center",
    i18nKey: "Voice_Panel_Text_Align",
    optionList: textAlignList,
    settingTab: "speech",
  },
  voicePanelSourceFontSize: {
    default: "18",
    i18nKey: "Voice_Panel_Source_Font_Size",
    optionList: tooltipFontSizeList,
    settingTab: "speech",
  },
  voicePanelTargetFontSize: {
    default: "18",
    i18nKey: "Voice_Panel_Target_Font_Size",
    optionList: tooltipFontSizeList,
    settingTab: "speech",
  },
  voicePanelSourceFontColor: {
    default: "#ffffffff",
    i18nKey: "Voice_Panel_Source_Font_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "speech",
  },
  voicePanelTargetFontColor: {
    default: "#ffffffff",
    i18nKey: "Voice_Panel_Target_Font_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "speech",
  },
  voicePanelSourceBorderColor: {
    default: "#000000b8",
    i18nKey: "Voice_Panel_Source_Border_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "speech",
  },
  voicePanelTargetBorderColor: {
    default: "#000000b8",
    i18nKey: "Voice_Panel_Target_Border_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "speech",
  },
  voicePanelBackgroundColor: {
    default: "#333333",
    i18nKey: "Voice_Panel_Background_Color",
    optionList: {},
    optionType: "colorPicker",
    menu: false,
    settingTab: "speech",
  },


  // remains
  subtitleButtonToggle: {
    default: "true",
    i18nKey: "Subtitle_Button_Toggle",
    optionList: toggleList,
    settingTab: "remains",
  },
  historyList: {
    default: [],
    i18nKey: "History_List",
    optionList: [],
    settingTab: "remains",
  },
  wordGroups: {
    // saved-word groups; id 1 is the default group (not deletable).
    // color = in-page highlight background, enabled = highlight on/off.
    // groups start disabled so the whole history isn't highlighted at once.
    // Ctrl+Shift+1..5 save the current translation into group 1..5.
    default: [
      { id: 1, name: "Group 1", color: "#21dc6d40", enabled: false, key: "CtrlShift1" },
      { id: 2, name: "Group 2", color: "#2196f340", enabled: false, key: "CtrlShift2" },
      { id: 3, name: "Group 3", color: "#ff980040", enabled: false, key: "CtrlShift3" },
      { id: 4, name: "Group 4", color: "#9c27b040", enabled: false, key: "CtrlShift4" },
      { id: 5, name: "Group 5", color: "#f4433640", enabled: false, key: "CtrlShift5" },
    ],
    i18nKey: "Word_Groups",
    optionList: [],
    settingTab: "remains",
  },
  saveContextMenu: {
    // global toggle: show "Save to <group>" right-click menus for all groups
    default: false,
    i18nKey: "Save_Context_Menu",
    optionList: [],
    settingTab: "remains",
  },
  historyRecordActions: {
    default: [],
    i18nKey: "History_Record_Actions",
    optionList: [],
    settingTab: "remains",
  },
  ignoreCallbackOptionList: {
    default: ["historyList"],
    i18nKey: "Ignore_Callback_Option_List",
    optionList: [],
    settingTab: "remains",
  },
  popupCount: {
    default: "0",
    i18nKey: "Popup_Count",
    optionList: [],
    settingTab: "remains",
  },
  coffeeCount: {
    default: "0",
    i18nKey: "Coffee_Count",
    optionList: [],
    settingTab: "remains",
  },
  syncPendingKeys: {
    default: [],
    i18nKey: "Sync_Pending_Keys",
    optionList: [],
    settingTab: "remains",
  },
  langPriority: {
    default: { auto: 9999999, null: 9999999 },
    i18nKey: "Language_Priority",
    optionList: [],
    settingTab: "remains",
  },
  mouseoverEventInterval: {
    // debounce (ms) before the mouseover tooltip appears after the cursor stops.
    // Exposed so users can make the tooltip show faster (lower = snappier). (#235)
    default: "300",
    i18nKey: "Tooltip_Show_Delay",
    optionList: mouseoverIntervalList,
    settingTab: "advanced",
  },
  cardPlayMeta: {
    default: ["image"],
    i18nKey: "Card_Play_Meta",
    optionList: [],
    settingTab: "remains",
  },
  lastSettingTab: {
    // remembers the last-viewed options tab (#83); hidden (remains tab)
    default: "MAIN",
    i18nKey: "Last_Setting_Tab",
    optionList: [],
    settingTab: "remains",
  },
  cardTagSelected: {
    default: [],
    i18nKey: "Card_Tag_Selected",
    optionList: [],
    settingTab: "remains",
  },
  deckStatus: {
    default: {},
    i18nKey: "Deck_Status",
    optionList: [],
    settingTab: "remains",
  },
  cardLen: {
    default: {},
    i18nKey: "Card_Length",
    optionList: [],
    settingTab: "remains",
  },

  syncSetting: {
    // On: mirror settings (not history/saved words — too large for sync) to the
    // browser account so they follow you across devices. Per-device opt-in. (#134)
    default: "false",
    i18nKey: "Sync_Setting",
    optionList: toggleList,
    settingTab: "backup",
  },
  importSetting: {
    i18nKey: "Import_Setting",
    optionList: [],
    settingTab: "backup",
    optionType: "button",
    icon: "mdi-file-upload",
    color: "primary",
    onClick: () => {
      importSettingOnclickFunc();
    },
  },
  exportSetting: {
    i18nKey: "Export_Setting",
    optionList: [],
    settingTab: "backup",
    optionType: "button",
    icon: "mdi-content-save",
    color: "green",
    onClick: async () => {
      exportSettingOnclickFunc();
    },
  },
  resetSetting: {
    i18nKey: "Reset_Setting",
    optionList: [],
    settingTab: "backup",
    optionType: "button",
    icon: "mdi-restore",
    color: "red",
    onClick: () => {
      resetSettingOnclickFunc();
    },
  },
};

function importSettingOnclickFunc() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json";
  input.onchange = (event) => {
    const file = event.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const settings = JSON.parse(e.target.result);

          browser.runtime
            .sendMessage({
              type: "importSetting",
              data: settings,
            })
            .then((response) => {
              if (response?.success) {
                location.reload();
              } else {
                alertImportFail();
              }
            });
        } catch (error) {
          console.error("Invalid JSON file:", error);
          alertImportFail();
        }
      };
      reader.readAsText(file);
    }
  };
  input.click();
}

function alertImportFail() {
  alert(
    browser.i18n.getMessage("Import_Failed") ||
      "This file is not a valid settings backup."
  );
}

async function exportSettingOnclickFunc() {
  var data = await browser.runtime.sendMessage({
    type: "exportSetting",
  });
  if (!data?.settingData) {
    return;
  }
  const settings = JSON.stringify(data.settingData, null, 2);
  const blob = new Blob([settings], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "mouse-tooltip-translator-settings.json";
  // the anchor must be in the document for the download to fire in some
  // browsers, and the object URL must outlive the click, else the download
  // silently does nothing (#264)
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function resetSettingOnclickFunc() {
  await browser.runtime.sendMessage({
    type: "resetSetting",
  });
  location.reload();
}

// Default values for settings get only default key
export var defaultData = Object.fromEntries(
  Object.entries(settingDict).map(([key, value]) => [key, value.default])
);

// renamed setting keys: oldKey -> newKey
// when a user has the old key in storage, copy its value to the new key
// (unless the new key is already set) and remove the old key
const DEPRECATED_KEY_MAP = {
  keyToggleMouseoverTextType: "keyHoldMouseoverTextType",
};

const DEFAULT_GROUP_ID = 1;

// for raw stored / synced / imported keys, returns whether anything changed
export function migrateSettingData(data) {
  return [
    renameDeprecatedKey,
    migrateWordGroups,
    migrateRecordWhen,
    replaceRemovedEngine,
    replaceRemovedLlmProvider,
  ]
    .map((migrate) => migrate(data))
    .some(Boolean);
}

function renameDeprecatedKey(data) {
  var isChanged = false;
  for (var [oldKey, newKey] of Object.entries(DEPRECATED_KEY_MAP)) {
    if (data[oldKey] === undefined) {
      continue;
    }
    data[newKey] ??= data[oldKey];
    delete data[oldKey];
    isChanged = true;
  }
  return isChanged;
}

// old "Default" group id 0 -> the 1-5 scheme
function migrateWordGroups(data) {
  var groups = data.wordGroups;
  if (!Array.isArray(groups) || !groups.some((g) => g?.id === 0)) {
    return false;
  }
  var hasDefaultGroup = groups.some((g) => g?.id === DEFAULT_GROUP_ID);
  data.wordGroups = groups
    .filter((g) => g?.id !== 0 || !hasDefaultGroup)
    .map((g) =>
      g.id === 0
        ? {
            ...g,
            id: DEFAULT_GROUP_ID,
            name: g.name === "Default" ? "Group 1" : g.name,
          }
        : g
    );
  for (var preset of defaultData.wordGroups) {
    if (!data.wordGroups.some((g) => g.id === preset.id)) {
      data.wordGroups.push({ ...preset });
    }
  }
  return true;
}

// the old global "Record when" becomes the auto-save trigger of group 1
function migrateRecordWhen(data) {
  var actions = data.historyRecordActions;
  if (!Array.isArray(actions) || !actions.length) {
    return false;
  }
  var isSelect = actions.includes("select");
  var isMouseover = actions.includes("mouseover");
  if (isSelect || isMouseover) {
    var key = isSelect && isMouseover ? "both" : isSelect ? "select" : "mouseover";
    data.wordGroups = (data.wordGroups || defaultData.wordGroups).map((g) =>
      g.id === DEFAULT_GROUP_ID ? { ...g, key } : g
    );
  }
  data.historyRecordActions = [];
  return true;
}

function replaceRemovedEngine(data) {
  if (
    data.translatorVendor == null ||
    Object.values(translatorList).includes(data.translatorVendor)
  ) {
    return false;
  }
  data.translatorVendor = defaultData.translatorVendor;
  return true;
}

// GitHub Models was retired on 2026-07-30
function replaceRemovedLlmProvider(data) {
  if (
    data.llmProvider == null ||
    Object.values(llmProviderList).includes(data.llmProvider)
  ) {
    return false;
  }
  var custom = data.llmProviderSettings?.custom;
  if (custom?.apiEndpoint) {
    data.llmProviderSettings = {
      ...data.llmProviderSettings,
      [data.llmProvider]: {
        apiEndpoint: data.llmApiEndpoint || "",
        apiKey: data.llmApiKey || "",
        model: data.llmModel || "",
      },
    };
    data.llmApiEndpoint = custom.apiEndpoint;
    data.llmApiKey = custom.apiKey || "";
    data.llmModel = custom.model || "";
  }
  data.llmProvider = "custom";
  return true;
}
