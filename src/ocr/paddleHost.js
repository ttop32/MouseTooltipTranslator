// runs PaddleOCR in a worker for the ocr iframe (Firefox) and the offscreen
// document (Chrome, Edge), answering on whatever port the request came with

import { getRecModel } from "/src/ocr/paddleModel.js";

var paddleWorker;
// under the page's own limit (ocrView requestTimeout, 180 s), so it answers first
var stuckTimeout = 120 * 1000;

// an address would be loaded with our permissions and the user's cookies
export function isValidOcrRequest(data) {
  return (
    data?.type === "ocr" &&
    typeof data.base64Url === "string" &&
    /^data:/i.test(data.base64Url)
  );
}

// port: anything with postMessage, a MessagePort or a runtime.Port
export function doPaddleOcr(request, port) {
  if (!getRecModel(request.lang)) {
    port.postMessage({ type: "ocrUnsupported" });
    return;
  }
  paddleWorker ??= new Worker(
    /* webpackChunkName: "paddleWorker" */
    new URL("./paddleWorker.js", import.meta.url)
  );
  var worker = paddleWorker;
  var { port1, port2 } = new MessageChannel();
  // the worker reads one request at a time, so one that hangs (a gpu that
  // stops answering) would keep every later one waiting forever: drop it
  // shortcut: the clock starts when the request is queued, so more than 120 s
  // of work queued ahead also ends it; time from the worker's start if that shows up
  var timer;
  var watch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      worker.terminate();
      if (paddleWorker === worker) paddleWorker = null;
      reply({ type: "ocrFail" });
    }, stuckTimeout);
  };
  var reply = (data) => {
    try {
      port.postMessage(data);
    } catch (err) {} // the asking tab went away
    if (data.type === "ocrProgress") {
      watch();
    } else {
      clearTimeout(timer);
      worker.removeEventListener("error", onError);
      port1.close();
    }
  };
  // a worker that can not start never answers
  var onError = (err) => {
    console.log(err);
    paddleWorker = null;
    reply({ type: "ocrLoadFail" });
  };
  worker.addEventListener("error", onError);
  port1.onmessage = ({ data }) => reply(data);
  watch();
  worker.postMessage(
    { type: request.type, lang: request.lang, base64Url: request.base64Url },
    [port2]
  );
}
