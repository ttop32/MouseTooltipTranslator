import browser from "webextension-polyfill";
import * as util from "/src/util";
import "/src/ocr/ocrOffscreen.js"; // image ocr runs here too, see there why

const audioLoadTimeout = 10 * 1000;
var audio;
var audioFinish = null; // ends the play promise of the current audio
var stopTtsTimestamp = 0;
var isUserPaused = false; // #124: true while the user paused (don't end the play promise)

const messageHandlers = {
  playAudioOffscreen: async (data) => ({ isFailed: !(await playAudio(data)) }),
  stopTTSOffscreen: stopAudio,
  pauseResumeTTSOffscreen: pauseResumeTTS,
};

(function initListener() {
  if (util.isFirefox()) {
    initOffscreenListener();
  }else{
    initBrowserListener();
  }  
})()

async function handleMessage(request, sendResponse) {
  var response;
  try {
    response = await messageHandlers[request.type](request.data);
  } catch (error) {
    console.log(error);
    response = { isFailed: true };
  }
  sendResponse({
    ...(response?.isFailed ? { isFailed: true } : {}),
    windowPostMessageProxy: request?.windowPostMessageProxy,
  });
}

function checkIsOwnMessage(request) {
  return Object.hasOwn(messageHandlers, request?.type);
}

// resolves to false when the audio could not be played
function playAudio({ source, rate = 1.0, volume = 1.0, timestamp }) {
  // a slow response must not cut off speech that was requested after it
  if (Number(timestamp) < stopTtsTimestamp) {
    return true;
  }
  stopAudioHTML();
  return new Promise((resolve) => {
    // handlers only touch their own audio, a replaced one may still fire late
    var current = new Audio(source);
    var loadTimer = setTimeout(() => finish(false), audioLoadTimeout);
    var finish = (isPlayed = true) => {
      clearTimeout(loadTimer);
      if (audio === current) {
        audio = null;
        audioFinish = null;
      }
      resolve(isPlayed);
    };
    audio = current;
    audioFinish = finish;
    try {
      current.volume = volume;
      current.playbackRate = rate;
      current.onended = () => finish();
      current.onerror = () => finish(false);
      // a user pause must NOT end the play promise (queue would advance and we
      // couldn't resume); only a real stop ends it (#124).
      current.onpause = () => {
        if (!isUserPaused) {
          finish();
        }
      };
      current.onloadeddata = () => {
        clearTimeout(loadTimer);
        if (audio === current && !isUserPaused) {
          startAudio();
        }
      };
    } catch (error) {
      console.log(error);
      finish(false);
    }
  });
}

function startAudio() {
  var finish = audioFinish;
  audio.play().catch((error) => {
    // pausing right after play() rejects it too
    if (!isUserPaused) {
      console.log(error);
      finish?.(false);
    }
  });
}

// #124: pause/resume the current TTS, preserving position. action = pause|resume
function pauseResumeTTS({ action }) {
  if (action == "pause") {
    isUserPaused = true;
    if (audio && !audio.paused && !audio.ended) {
      audio.pause(); // keeps currentTime -> resume continues from here
    }
  } else {
    isUserPaused = false;
    if (audio && audio.paused && !audio.ended) {
      startAudio();
    }
  }
}

function stopAudio({ timestamp }) {
  if (Number(timestamp) < stopTtsTimestamp) {
    return;
  }
  stopTtsTimestamp = Number(timestamp);
  isUserPaused = false; // a stop overrides any pause
  stopAudioHTML();
}
function stopAudioHTML() {
  audio?.pause();
  audioFinish?.();
}


// firefox

function initBrowserListener() {
  browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!checkIsOwnMessage(request)) {
      return;
    }
    handleMessage(request, sendResponse);
    return true;
  });
}
function initOffscreenListener(){
  window.addEventListener(
    "message",
    function ({ data }) {
      if (checkIsOwnMessage(data)) {
        handleMessage(data, postMessage);
      }
    },
    false
  );
  
}

function postMessage(data) {
  window.parent.postMessage(data, "*");
}
