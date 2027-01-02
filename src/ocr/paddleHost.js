// runs PaddleOCR in a worker for the ocr iframe (Firefox) and the offscreen
// document (Chrome, Edge), answering on whatever port the request came with

import { getRecModel } from "/src/ocr/paddleModel.js";

var paddleWorker;
var gpuState; // undefined, "warming" or "done" for the current worker
var idleTimer;
// under the page's own limit (ocrView requestTimeout, 180 s), so it answers first
var stuckTimeout = 120 * 1000;
// the models take ~500 MB, given back when ocr is not used for a while
var idleTimeout = 5 * 60 * 1000;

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
  clearTimeout(idleTimer);
  if (!paddleWorker) {
    paddleWorker = startWorker("cpu");
    gpuState = undefined;
  }
  var data = { type: request.type, lang: request.lang, base64Url: request.base64Url };
  askWorker(paddleWorker, data, (res) => {
    try {
      port.postMessage(res);
    } catch (err) {} // the asking tab went away
    if (res.type === "ocrSuccess") warmGpu(data);
    if (res.type !== "ocrProgress") stopWhenIdle();
  });
}

function startWorker(name) {
  var worker = new Worker(
    /* webpackChunkName: "paddleWorker" */
    new URL("./paddleWorker.js", import.meta.url),
    { name }
  );
  worker.busy = 0;
  return worker;
}

// the cpu answers at once, but its wasm memory never shrinks, and the gpu
// builds its programs for many seconds on its first images: so a second
// worker reads the same image on the gpu, then takes over from the cpu one
function warmGpu(data) {
  if (gpuState || !navigator.gpu) return;
  gpuState = "warming";
  var cpuWorker = paddleWorker;
  var gpuWorker = startWorker("gpu");
  askWorker(gpuWorker, { ...data, gpu: true }, (res) => {
    if (res.type === "ocrProgress") return;
    if (res.isGpu && paddleWorker === cpuWorker) {
      paddleWorker = gpuWorker;
      stopWhenFree(cpuWorker);
    } else {
      gpuWorker.terminate(); // no usable gpu, or the cpu worker was replaced meanwhile
    }
    gpuState = "done";
    stopWhenIdle(); // the idle check skipped a worker that was warming
  });
}

function stopWhenFree(worker) {
  if (worker.busy) {
    worker.isRetired = true; // askWorker ends it after its last answer
  } else {
    worker.terminate();
  }
}

function stopWhenIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!paddleWorker || paddleWorker.busy || gpuState === "warming") return;
    paddleWorker.terminate();
    paddleWorker = null;
  }, idleTimeout);
}

// onReply gets every message of the request, ending with one that is not progress
function askWorker(worker, data, onReply) {
  var { port1, port2 } = new MessageChannel();
  worker.busy++;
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
  var isDone = false;
  var reply = (res) => {
    if (isDone) return;
    if (res.type === "ocrProgress") {
      watch();
    } else {
      isDone = true;
      clearTimeout(timer);
      worker.removeEventListener("error", onError);
      port1.close();
      worker.busy--;
      if (worker.isRetired && !worker.busy) worker.terminate();
    }
    onReply(res);
  };
  // a worker that can not start never answers
  var onError = (err) => {
    console.log(err);
    if (paddleWorker === worker) paddleWorker = null;
    reply({ type: "ocrLoadFail" });
  };
  worker.addEventListener("error", onError);
  port1.onmessage = ({ data }) => reply(data);
  watch();
  worker.postMessage(data, [port2]);
}
