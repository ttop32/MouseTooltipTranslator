// Geometry and text steps around the PP-OCR models, without any browser api

const minBoxSide = 3;

// text regions of the detection map as rotated boxes {cx, cy, w, h, angle}
export function findBoxes(map, width, height, { thresh, boxThresh, unclipRatio }) {
  const seen = new Uint8Array(width * height);
  const boxes = [];
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || map[start] <= thresh) continue;
    const stack = [start];
    const rows = new Map(); // y -> [min x, max x]
    let sum = 0;
    let count = 0;
    seen[start] = 1;
    while (stack.length) {
      const index = stack.pop();
      const x = index % width;
      const y = (index - x) / width;
      const row = rows.get(y);
      if (!row) {
        rows.set(y, [x, x]);
      } else {
        row[0] = Math.min(row[0], x);
        row[1] = Math.max(row[1], x);
      }
      sum += map[index];
      count++;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (!seen[next] && map[next] > thresh) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    if (sum / count < boxThresh) continue;
    const points = [...rows].flatMap(([y, [x0, x1]]) => [
      [x0, y],
      [x1, y],
    ]);
    const box = getMinAreaBox(points);
    if (Math.min(box.w, box.h) < minBoxSide) continue;
    // the model is trained on shrunk text, grow the box back
    const grow = (box.w * box.h * unclipRatio) / (box.w + box.h);
    boxes.push({ ...box, w: box.w + grow, h: box.h + grow });
  }
  return boxes;
}

function getConvexHull(points) {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const hull = [];
    for (const point of list) {
      while (hull.length > 1 && cross(hull.at(-2), hull.at(-1), point) <= 0) {
        hull.pop();
      }
      hull.push(point);
    }
    return hull.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

// angle stays within ±45°, so w runs along the x axis and h along the y axis
export function getMinAreaBox(points) {
  const hull = getConvexHull(points);
  let best;
  hull.forEach((point, i) => {
    const next = hull[(i + 1) % hull.length];
    let angle = Math.atan2(next[1] - point[1], next[0] - point[0]);
    angle -= Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const us = hull.map(([x, y]) => x * cos + y * sin);
    const vs = hull.map(([x, y]) => y * cos - x * sin);
    const [u0, u1] = [Math.min(...us), Math.max(...us)];
    const [v0, v1] = [Math.min(...vs), Math.max(...vs)];
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const u = (u0 + u1) / 2;
      const v = (v0 + v1) / 2;
      best = {
        area,
        cx: u * cos - v * sin,
        cy: u * sin + v * cos,
        w: u1 - u0,
        h: v1 - v0,
        angle,
      };
    }
  });
  const { area, ...box } = best || { cx: 0, cy: 0, w: 0, h: 0, angle: 0 };
  return box;
}

export function getBoxBounds({ cx, cy, w, h, angle }) {
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const halfW = (w * cos + h * sin) / 2;
  const halfH = (w * sin + h * cos) / 2;
  return { x0: cx - halfW, y0: cy - halfH, x1: cx + halfW, y1: cy + halfH };
}

export function isVerticalBox({ w, h }) {
  return h >= w * 1.5;
}

// blocked: classes the language does not use
export function decodeCtc(data, steps, classes, charDict, blocked) {
  let text = "";
  let score = 0;
  let count = 0;
  let prev = 0;
  for (let step = 0; step < steps; step++) {
    let best = 0;
    const offset = step * classes;
    for (let i = 1; i < classes; i++) {
      if (data[offset + i] > data[offset + best] && !blocked?.[i]) best = i;
    }
    if (best && best !== prev) {
      text += charDict[best - 1];
      score += data[offset + best];
      count++;
    }
    prev = best;
  }
  return { text, confidence: count ? (score / count) * 100 : 0 };
}

const minConfidence = 70; // specks read as single letters
const minNearConfidence = 55;
const kanji = /\p{sc=Han}/u;

// the model also knows Chinese, whose variants of a kanji win now and then
export function getBlockedClasses(charDict, lang) {
  if (!lang.startsWith("jpn")) return;
  const bytes = [];
  for (let lead = 0x81; lead <= 0xfc; lead++) {
    if (lead >= 0xa0 && lead < 0xe0) continue;
    for (let trail = 0x40; trail <= 0xfc; trail++) {
      if (trail !== 0x7f) bytes.push(lead, trail);
    }
  }
  const japanese = new Set(
    new TextDecoder("shift_jis").decode(new Uint8Array(bytes))
  );
  return [false, ...charDict.map((c) => kanji.test(c) && !japanese.has(c))];
}

// small kana beside a kanji only tell how to read it
export function removeRuby(lines) {
  return lines.filter(
    (line) =>
      kanji.test(line.text) || !lines.some((base) => isRubyOf(line, base))
  );
}

function isRubyOf(line, base) {
  if (line === base || !kanji.test(base.text)) return false;
  const p = getSpan({ bbox: line.bbox, vertical: base.vertical });
  const q = getSpan(base);
  const size = q.far - q.near;
  const gap = q.near - p.far;
  return (
    p.far - p.near < size * 0.65 &&
    gap > -size * 0.6 &&
    gap < size * 0.4 &&
    (p.near + p.far) / 2 < q.near + size * 0.35 &&
    getOverlap(p.start, p.end, q.start, q.end) > (p.end - p.start) * 0.6
  );
}

// an unsure line counts when it continues a sure one
export function removeUnsure(lines) {
  const sure = lines.filter((line) => line.confidence >= minConfidence);
  return lines.filter(
    (line) =>
      line.confidence >= minConfidence ||
      (line.confidence >= minNearConfidence &&
        line.text.length > 1 &&
        sure.some((other) => isNear(line, other)))
  );
}

// joins the lines of a paragraph or a speech balloon, so they are translated
// together. line: {text, confidence, bbox, vertical}
export function groupLines(lines) {
  const groups = [];
  for (const line of lines) {
    const near = groups.filter((group) => group.some((other) => isNear(line, other)));
    const merged = [line, ...near.flat()];
    near.forEach((group) => groups.splice(groups.indexOf(group), 1));
    groups.push(merged);
  }
  return groups.map(joinGroup).sort((a, b) => a.bbox.y0 - b.bbox.y0);
}

// positions along the reading direction (start, end) and across it (near, far)
function getSpan({ bbox, vertical }) {
  return vertical
    ? { start: bbox.y0, end: bbox.y1, near: -bbox.x1, far: -bbox.x0 }
    : { start: bbox.x0, end: bbox.x1, near: bbox.y0, far: bbox.y1 };
}

function getOverlap(a0, a1, b0, b1) {
  return Math.min(a1, b1) - Math.max(a0, b0);
}

function isNear(a, b) {
  if (a.vertical !== b.vertical) return false;
  const p = getSpan(a);
  const q = getSpan(b);
  const sizeP = p.far - p.near;
  const sizeQ = q.far - q.near;
  const size = Math.min(sizeP, sizeQ);
  if (Math.max(sizeP, sizeQ) > size * 1.8) return false;
  const along = getOverlap(p.start, p.end, q.start, q.end);
  const across = getOverlap(p.near, p.far, q.near, q.far);
  // balloons that touch hold columns of the same position, one below the other
  const isSameLine =
    across > size * 0.5 && along > -size * (a.vertical ? 0.5 : 1);
  const isNextLine =
    across > -size * 0.8 &&
    along > Math.min(p.end - p.start, q.end - q.start) * 0.3;
  return isSameLine || isNextLine;
}

function joinGroup(group) {
  const items = group
    .map((line) => ({ ...line, ...getSpan(line) }))
    .sort((a, b) => a.near + a.far - (b.near + b.far));
  const rows = [];
  for (const item of items) {
    const row = rows.at(-1);
    const isSameRow =
      row &&
      getOverlap(row[0].near, row[0].far, item.near, item.far) >
        (item.far - item.near) * 0.5;
    isSameRow ? row.push(item) : rows.push([item]);
  }
  return {
    text: rows
      .map((row) =>
        row
          .sort((a, b) => a.start - b.start)
          .map((item) => item.text)
          .join(group[0].vertical ? "" : " ")
      )
      .join("\n"),
    confidence:
      group.reduce((sum, line) => sum + line.confidence, 0) / group.length,
    bbox: {
      x0: Math.min(...group.map(({ bbox }) => bbox.x0)),
      y0: Math.min(...group.map(({ bbox }) => bbox.y0)),
      x1: Math.max(...group.map(({ bbox }) => bbox.x1)),
      y1: Math.max(...group.map(({ bbox }) => bbox.y1)),
    },
  };
}
