//ocr process, listen image from contents js and respond text
//1. listen to get image from iframe host
//2. use tesseract to process ocr to image to get text
//3. resend result to host

import Tesseract from "tesseract.js";
import browser from "webextension-polyfill";
import { v4 as uuidv4 } from "uuid";

var schedulerList = {};
var opencvPort;
var loadTimeout = 1000 * 120; // first use downloads the language data
var isDebug = window.name?.includes("Debug") || false;

window.addEventListener(
  "message",
  async function ({ data, ports }) {
    // answer only through the port that came with the request; posting to the
    // parent window would let the page read the captured image and text
    var port = ports[0];
    if (!port) {
      return;
    }
    if (data.type === "ocr") {
      doOcr(data, port);
    } else if (data.type === "init") {
      getScheduler(data.lang, data.mode).then(
        () => port.postMessage({ type: "initSuccess" }),
        () => port.postMessage({ type: "initFail" })
      );
    } else if (data.type === "segmentBox") {
      (await getOpencvPort()).postMessage(data, [port]);
    }
  },
  false
);

// ocr ===========================================================

// opencv needs a sandboxed page, whose origin is opaque, so the page around us
// could navigate that frame and pose as it. The random id is only known to the
// document we loaded, and the port stays bound to that document.
function getOpencvPort() {
  opencvPort ??= new Promise((resolve) => {
    var id = uuidv4();
    window.addEventListener("message", function onReady({ data, ports }) {
      if (data?.type === "opencvReady" && data.id === id) {
        window.removeEventListener("message", onReady);
        resolve(ports[0]);
      }
    });
    var iframe = document.createElement("iframe");
    iframe.name = isDebug ? "opencvFrameDebug" : "opencvFrame";
    iframe.src = browser.runtime.getURL("/opencvHandler.html") + "#" + id;
    document.body.appendChild(iframe);
  });
  return opencvPort;
}

async function doOcr(request, port) {
  var type = "ocrSuccess";
  var ocrData = [];

  try {
    await getScheduler(request.lang, request.mode);
  } catch (err) {
    console.log(err);
    port.postMessage({ type: "ocrLoadFail" });
    return;
  }

  try {
    var canvas = await loadImage(request.base64Url);
    
    if(isDebug){
      document.body.appendChild(canvas);
    }

    ocrData = await useTesseract(
      canvas,
      request.lang,
      request.bboxList,
      request.mode
    );
  } catch (err) {
    console.log(err);
    type = "ocrFail";
  }

  port.postMessage({ type, ocrData });
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    var image = new Image(); //image get
    image.onload = () => {
      var canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
      resolve(canvas);
    };
    image.onerror = reject;
    image.src = url;
  });
}

//create ocr worker and processs ocr
function useTesseract(image, lang, rectangles, mode) {
  return new Promise(async function (resolve, reject) {
    try {
      var data = [];
      var scheduler = await getScheduler(lang, mode);
      // //ocr on plain image
      if (mode.includes("auto")) {
        var d = await scheduler.addJob("recognize", image);
        data = [d];

        //ocr on opencv processed image with bbox
      } else {
        data = await Promise.all(
          rectangles.map((rectangle) =>
            scheduler.addJob("recognize", image, {
              rectangle,
            })
          )
        );
      }

      resolve(data);
    } catch (err) {
      console.log(err);
      reject();
    }
  });
}

function getModeId(lang, mode) {
  var modeFront = mode.split("_")[0];
  return lang + "_" + modeFront;
}

function getScheduler(lang, mode) {
  var id = getModeId(lang, mode);
  schedulerList[id] ??= createScheduler(lang, mode).catch((err) => {
    delete schedulerList[id]; // let the next request try again
    throw err;
  });
  return schedulerList[id];
}

async function createScheduler(lang, mode) {
  var scheduler = Tesseract.createScheduler();
  var workerIndexList = mode.includes("auto") ? [0] : [0, 1, 2, 3];
  var tessedit_pageseg_mode = mode.includes("auto")
    ? Tesseract.PSM.AUTO_ONLY
    : lang.includes("vert")
    ? Tesseract.PSM.SINGLE_BLOCK_VERT_TEXT
    : Tesseract.PSM.SINGLE_BLOCK;
  try {
    await Promise.all(
      workerIndexList.map(async () => {
        var worker = await createWorker(lang);
        scheduler.addWorker(worker);
        await worker.setParameters({
          user_defined_dpi: "100",
          tessedit_pageseg_mode,
        });
      })
    );
  } catch (err) {
    scheduler.terminate();
    throw err;
  }
  return scheduler;
}

// createWorker never settles when the language data fails to load, the failure
// only reaches errorHandler
function createWorker(lang) {
  return new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error("ocr load timeout")), loadTimeout);
    Tesseract.createWorker(lang, 1, {
      workerBlobURL: false,
      workerPath: browser.runtime.getURL("/tesseract/worker.min.js"),
      corePath: browser.runtime.getURL("/tesseract/tesseract-core-lstm.wasm.js"),
      errorHandler: reject,
      // logger: (m) => console.log(m), // Add logger here
    }).then(resolve, reject);
  });
}
