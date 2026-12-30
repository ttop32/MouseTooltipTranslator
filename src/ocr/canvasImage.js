import * as util from "/src/util";

const probeSize = 32;

// a manga viewer draws its pages on a canvas. {base64Url, width, height}
export async function getCanvasImage(canvas) {
  try {
    if (!isBlank(canvas)) {
      return {
        base64Url: canvas.toDataURL(),
        width: canvas.width,
        height: canvas.height,
      };
    }
  } catch (err) {
    // holds an image of another site, only a screenshot shows it
  }
  return await captureElement(canvas);
}

// a webgl canvas reads as empty once it has been painted
function isBlank(canvas) {
  const probe = document.createElement("canvas");
  probe.width = probe.height = probeSize;
  const ctx = probe.getContext("2d");
  ctx.drawImage(canvas, 0, 0, probeSize, probeSize);
  return ctx.getImageData(0, 0, probeSize, probeSize).data.every((v) => !v);
}

async function captureElement(element) {
  const offset = getFrameOffset();
  if (!offset) return {};
  // let a hidden notice leave the screen first
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  );
  const rect = element.getBoundingClientRect();
  const { dataUrl } =
    (await util.sendMessage({ type: "captureVisibleTab" })) || {};
  if (!dataUrl) return {};
  const screen = await loadImage(dataUrl);
  const scale = screen.naturalWidth / window.top.innerWidth;
  // same shape as the element, the part outside the screen stays white
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(rect.width * scale);
  canvas.height = Math.round(rect.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(
    screen,
    -(rect.left + offset.x) * scale,
    -(rect.top + offset.y) * scale
  );
  return {
    base64Url: canvas.toDataURL(),
    width: canvas.width,
    height: canvas.height,
  };
}

// place of this frame in the tab, nothing when a frame of another site is around it
function getFrameOffset() {
  let x = 0;
  let y = 0;
  for (let win = window; win !== window.top; win = win.parent) {
    let frame;
    try {
      frame = win.frameElement;
    } catch (err) {
      // another site
    }
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    x += rect.left + frame.clientLeft;
    y += rect.top + frame.clientTop;
  }
  return { x, y };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}
