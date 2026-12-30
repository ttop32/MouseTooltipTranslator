// speech recognition================================

var listenEngine;
var listening = false;

export function initSpeechRecognition(
  recognitionCallbackFn,
  finCallbackFn,
  errorCallbackFn
) {
  // future plan, migration to background service worker
  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    return false;
  }
  listenEngine = new SpeechRecognition();
  listenEngine.continuous = true;
  listenEngine.interimResults = true;
  listenEngine.onerror = function (event) {
    console.log(event);
    errorCallbackFn?.(event.error);
  };
  listenEngine.onend = function () {
    listening = false;
    finCallbackFn();
  };

  listenEngine.onresult = function (event) {
    var isFinal = false;
    var interimTranscript = "";
    var finalTranscript = "";
    for (var i = event.resultIndex; i < event.results.length; ++i) {
      if (event.results[i].isFinal) {
        finalTranscript += event.results[i][0].transcript;
        isFinal = true;
      } else {
        interimTranscript += event.results[i][0].transcript;
      }
    }
    if (isFinal) {
      recognitionCallbackFn(finalTranscript, true);
    }
    if (interimTranscript || !isFinal) {
      recognitionCallbackFn(interimTranscript, false);
    }
    // console.log("-------------------------------");
    // console.log(finalTranscript);
    // console.log(interimTranscript);
  };
  return true;
}

export function initSpeechRecognitionLang(setting) {
  setSpeechRecognitionLang(setting["speechRecognitionLanguage"]);
}

export function setSpeechRecognitionLang(lang) {
  if (!listenEngine) {
    return;
  }
  listenEngine.lang = lang;
}

export function stopSpeechRecognition() {
  if (!listening) {
    return;
  }
  // console.log("stop listen");
  listenEngine?.stop();
}

export function startSpeechRecognition() {
  if (listening || !listenEngine) {
    return;
  }
  // console.log("start listen");
  // set before onstart: the key can be released while permission is asked
  listening = true;
  try {
    listenEngine.start();
  } catch (error) {
    listening = false;
    console.log(error);
  }
}
