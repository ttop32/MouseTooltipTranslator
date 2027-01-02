//PaddleOCR (PP-OCR) in a worker, so ocr.html stays responsive
//1. download the models at first use, keep them in Cache Storage
//2. find text lines, read each line, join lines to blocks
//3. answer through the port of the request

import * as ort from "onnxruntime-web/webgpu";
import {
  detModel,
  getRecModel,
  getModelFiles,
  parseCharDict,
} from "/src/ocr/paddleModel.js";
import {
  findBoxes,
  getBoxBounds,
  isVerticalBox,
  decodeCtc,
  getBlockedClasses,
  removeRuby,
  removeUnsure,
  groupLines,
} from "/src/ocr/paddleText.js";

const shortSide = 1152;
const maxUpscale = 2;
const tileSize = 1664;
const tileOverlap = 320;
const detOption = { thresh: 0.3, boxThresh: 0.6, unclipRatio: 1.7 };
const recHeight = 48;
const maxRecWidth = 3200;
const downloadIdleTimeout = 30 * 1000;

// threads need cross origin isolation: the offscreen document has it, the
// ocr iframe inside a web page does not
ort.env.wasm.numThreads = self.crossOriginIsolated
  ? Math.min(4, navigator.hardwareConcurrency || 1)
  : 1;

var det;
var rec;
var detBytes; // kept until the gpu has its own sessions
var useGpu = false;
var isGpuTried = false;
var queue = Promise.resolve();

self.onmessage = ({ data, ports }) => {
  queue = queue.then(() => handleRequest(data, ports[0]));
};

async function handleRequest({ lang, base64Url }, port) {
  try {
    await loadModels(getRecModel(lang), port);
  } catch (err) {
    console.log(err);
    port.postMessage({ type: "ocrLoadFail" });
    return;
  }
  try {
    rec.blocked = getBlockedClasses(rec.charDict, lang);
    var blocks = await recognize(base64Url);
    port.postMessage({
      type: "ocrSuccess",
      ocrData: [{ data: { blocks } }],
    });
  } catch (err) {
    console.log(err);
    port.postMessage({ type: "ocrFail", ocrData: [] });
  }
  if (!isGpuTried) {
    isGpuTried = true;
    queue = queue.then(moveToGpu); // after the requests already waiting
  }
}

// model ===========================================================

async function loadModels(recName, port) {
  if (det && rec?.name === recName) {
    return;
  }
  var files = [...getModelFiles(detModel), ...getModelFiles(recName)];
  var [newDetBytes, recBytes, ymlBytes] = await loadFiles(files, port);
  if (!det) {
    det = await createSession(newDetBytes);
    detBytes = useGpu ? null : newDetBytes;
  }
  if (rec?.name !== recName) {
    await rec?.session.release();
    rec = null;
    rec = {
      name: recName,
      session: await createSession(recBytes),
      bytes: useGpu ? null : recBytes,
      charDict: parseCharDict(new TextDecoder().decode(ymlBytes)),
    };
  }
}

// the gpu reads a page several times faster, but its first run builds its
// programs for many seconds; so the cpu reads until the gpu is ready
async function createSession(bytes) {
  if (useGpu) {
    try {
      return await createOn(bytes, "webgpu");
    } catch (err) {
      console.log(err);
      useGpu = false;
    }
  }
  return await createOn(bytes, "wasm");
}

function createOn(bytes, provider) {
  return ort.InferenceSession.create(bytes, {
    logSeverityLevel: 3, // errors only, printing a warning throws once drop_console has run
    executionProviders: [provider],
  });
}

// gpu sessions, run once on blank input to build their programs, then swapped
// in for the cpu ones; a gpu that fails leaves the cpu reading
async function moveToGpu() {
  if (!det || !rec?.bytes || !(await hasGpu())) return;
  var gpuDet, gpuRec;
  try {
    gpuDet = await createOn(detBytes, "webgpu");
    gpuRec = await createOn(rec.bytes, "webgpu");
    await run(gpuDet, blankTensor(960, 960));
    await run(gpuRec, blankTensor(320, recHeight));
  } catch (err) {
    console.log(err);
    await gpuDet?.release().catch(() => {});
    await gpuRec?.release().catch(() => {});
    return;
  }
  await det.release();
  await rec.session.release();
  det = gpuDet;
  rec.session = gpuRec;
  rec.bytes = detBytes = null;
  useGpu = true;
}

function blankTensor(width, height) {
  return new ort.Tensor("float32", new Float32Array(3 * width * height), [1, 3, height, width]);
}

var gpu;
function hasGpu() {
  gpu ??= Promise.resolve(navigator.gpu?.requestAdapter())
    .then((adapter) => !!adapter)
    .catch(() => false);
  return gpu;
}

async function loadFiles(files, port) {
  var cache = await caches.open("paddleOcr");
  var cached = await Promise.all(files.map(({ url }) => readCache(cache, url)));
  var total = files.reduce((sum, { size }, i) => sum + (cached[i] ? 0 : size), 0);
  var loaded = 0;
  var onProgress = (length) => {
    loaded += length;
    port.postMessage({ type: "ocrProgress", loaded, total });
  };
  return await Promise.all(
    files.map(async (file, i) => {
      var bytes = cached[i] || (await download(file, onProgress));
      if ((await getHash(bytes)) !== file.hash) {
        await cache.delete(file.url);
        throw new Error("model checksum mismatch " + file.url);
      }
      if (!cached[i]) {
        // a full disk must not stop the ocr
        await cache.put(file.url, new Response(bytes)).catch(console.log);
      }
      return bytes;
    })
  );
}

async function readCache(cache, url) {
  var res = await cache.match(url);
  return res && new Uint8Array(await res.arrayBuffer());
}

async function download({ url, size }, onProgress) {
  // a stalled download would block every later request in the queue
  var controller = new AbortController();
  var abort = () => controller.abort();
  var timer = setTimeout(abort, downloadIdleTimeout);
  try {
    var res = await fetch(url, {
      credentials: "omit",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error("model download failed " + res.status);
    }
    var bytes = new Uint8Array(size);
    var offset = 0;
    var reader = res.body.getReader();
    for (;;) {
      var { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(abort, downloadIdleTimeout);
      bytes.set(value, offset); // throws when longer than the known size
      offset += value.length;
      onProgress(value.length);
    }
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

async function getHash(bytes) {
  var hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// ocr ===========================================================

async function recognize(base64Url) {
  var image = await createImageBitmap(await (await fetch(base64Url)).blob());
  var lines = [];
  for (var box of await detect(image)) {
    var { text, confidence } = await readLine(image, box);
    if (text.trim()) {
      lines.push({
        text: text.trim(),
        confidence,
        bbox: getBoxBounds(box),
        vertical: isVerticalBox(box),
      });
    }
  }
  image.close();
  return groupLines(removeUnsure(removeRuby(lines)));
}

// long images (webtoons) are read in overlapping tiles, a line belongs to the
// tile that has its center away from the cut
async function detect(image) {
  var scale = Math.min(maxUpscale, shortSide / Math.min(image.width, image.height));
  var width = Math.round(image.width * scale);
  var height = Math.round(image.height * scale);
  var boxes = [];
  for (var [y0, y1] of getTiles(height)) {
    for (var [x0, x1] of getTiles(width)) {
      for (var box of await detectTile(image, scale, x0, y0, x1 - x0, y1 - y0)) {
        if (
          isInTile(box.cx, x0, x1, width) &&
          isInTile(box.cy, y0, y1, height)
        ) {
          boxes.push({
            cx: box.cx / scale,
            cy: box.cy / scale,
            w: box.w / scale,
            h: box.h / scale,
            angle: box.angle,
          });
        }
      }
    }
  }
  return boxes;
}

function getTiles(length) {
  var tiles = [];
  for (var start = 0; ; start += tileSize - tileOverlap) {
    var end = Math.min(length, start + tileSize);
    tiles.push([start, end]);
    if (end === length) return tiles;
  }
}

function isInTile(center, start, end, length) {
  return (
    (start === 0 || center >= start + tileOverlap / 2) &&
    (end === length || center < end - tileOverlap / 2)
  );
}

async function detectTile(image, scale, x, y, width, height) {
  var w = Math.max(32, Math.ceil(width / 32) * 32);
  var h = Math.max(32, Math.ceil(height / 32) * 32);
  var ctx = getContext(w, h);
  ctx.setTransform(scale, 0, 0, scale, -x, -y);
  ctx.drawImage(image, 0, 0);
  var input = toTensor(ctx, w, h, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  var output = await run(det, input);
  return findBoxes(output.data, w, h, detOption).map((box) => ({
    ...box,
    cx: box.cx + x,
    cy: box.cy + y,
  }));
}

async function readLine(image, box) {
  var isVertical = isVerticalBox(box);
  var [length, thickness] = isVertical ? [box.h, box.w] : [box.w, box.h];
  var scale = recHeight / thickness;
  var width = Math.min(maxRecWidth, Math.max(1, Math.ceil(length * scale)));
  // few widths, so the gpu does not build its programs again for every line
  var paddedWidth = Math.ceil(width / 320) * 320;
  var ctx = getContext(paddedWidth, recHeight);
  ctx.fillStyle = "#808080"; // zero for the model
  ctx.fillRect(width, 0, paddedWidth - width, recHeight);
  ctx.beginPath();
  ctx.rect(0, 0, width, recHeight);
  ctx.clip();
  ctx.translate(width / 2, recHeight / 2);
  ctx.scale(width / length, scale);
  // vertical lines are turned counterclockwise, as the models are trained
  ctx.rotate(-box.angle - (isVertical ? Math.PI / 2 : 0));
  ctx.translate(-box.cx, -box.cy);
  ctx.drawImage(image, 0, 0);
  var half = [0.5, 0.5, 0.5];
  var output = await run(rec.session, toTensor(ctx, paddedWidth, recHeight, half, half));
  var [, steps, classes] = output.dims;
  if (classes !== rec.charDict.length + 1) {
    throw new Error("dictionary does not fit the model");
  }
  return decodeCtc(output.data, steps, classes, rec.charDict, rec.blocked);
}

function getContext(width, height) {
  var ctx = new OffscreenCanvas(width, height).getContext("2d", {
    willReadFrequently: true,
  });
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#fff"; // transparent images
  ctx.fillRect(0, 0, width, height);
  return ctx;
}

// the models take blue, green, red planes
function toTensor(ctx, width, height, mean, std) {
  var { data } = ctx.getImageData(0, 0, width, height);
  var size = width * height;
  var planes = new Float32Array(size * 3);
  for (var i = 0; i < size; i++) {
    for (var c = 0; c < 3; c++) {
      planes[c * size + i] = (data[i * 4 + 2 - c] / 255 - mean[c]) / std[c];
    }
  }
  return new ort.Tensor("float32", planes, [1, 3, height, width]);
}

async function run(session, tensor) {
  var output = await session.run({ [session.inputNames[0]]: tensor });
  return output[session.outputNames[0]];
}
