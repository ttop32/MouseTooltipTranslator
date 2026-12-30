// pdf.js puts every line (or a part of it) in its own absolutely positioned
// <span>, so lines and paragraphs have to be rebuilt from the positions.
// Items and rects are in the order pdf.js wrote them.

const SPACELESS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\uFF00-\uFFEF]/u;

const getHeight = (rect) => rect.bottom - rect.top;

export function isSamePdfLine(a, b) {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlap > Math.min(getHeight(a), getHeight(b)) * 0.3;
}

export function getPdfLineSeparator(prev, next) {
  if (/\s$/.test(prev) || /^\s/.test(next)) {
    return "";
  }
  return SPACELESS.test(prev.at(-1) ?? "") && SPACELESS.test(next[0] ?? "")
    ? ""
    : " ";
}

export function joinPdfText(prev, next) {
  const text = prev.trimEnd();
  if (/\p{L}[-\u00AD]$/u.test(text) && /^\s*\p{Ll}/u.test(next)) {
    return text.slice(0, -1) + next.trimStart();
  }
  if (SPACELESS.test(text.at(-1) ?? "") && SPACELESS.test(next[0] ?? "")) {
    return text + next;
  }
  return prev + getPdfLineSeparator(prev, next) + next;
}

// -> [[item, ...], ...] one array per paragraph
export function groupPdfParagraphs(items) {
  const lines = groupLines(items);
  const pitchLimit = getPitchLimit(lines);
  const paragraphs = [];
  let current = null;
  lines.forEach((line, i) => {
    const prev = lines[i - 1];
    if (!current || !isParagraphContinued(prev, line, current, pitchLimit)) {
      current = [];
      paragraphs.push(current);
    }
    current.push(line);
  });
  return paragraphs.map((list) => list.flatMap((line) => line.items));
}

function groupLines(items) {
  const lines = [];
  for (const item of items) {
    const line = lines.at(-1);
    const gap = line ? item.left - line.right : 0;
    const height = getHeight(item);
    if (line && isSamePdfLine(line, item) && gap > -height && gap < height * 2) {
      line.items.push(item);
      line.right = Math.max(line.right, item.right);
      // a superscript must not become the size of the line
      if (height > getHeight(line)) {
        line.top = item.top;
        line.bottom = item.bottom;
      }
      continue;
    }
    const { left, right, top, bottom } = item;
    lines.push({ left, right, top, bottom, items: [item] });
  }
  return lines;
}

const getPitch = (a, b) => (b.top + b.bottom - a.top - a.bottom) / 2;

function isStacked(a, b) {
  const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const ratio = getHeight(a) / getHeight(b);
  return (
    getPitch(a, b) > 0 &&
    overlap > Math.min(a.right - a.left, b.right - b.left) * 0.5 &&
    ratio > 0.8 &&
    ratio < 1.25
  );
}

// the usual line distance of the page, so double spaced text is not cut up
function getPitchLimit(lines) {
  const pitches = lines
    .slice(1)
    .map((line, i) => [lines[i], line])
    .filter(([a, b]) => isStacked(a, b))
    .map(([a, b]) => getPitch(a, b) / getHeight(a))
    .filter((pitch) => pitch < 3)
    .sort((a, b) => a - b);
  const median = pitches[Math.floor((pitches.length - 1) / 2)] ?? 1.3;
  return median * 1.25;
}

function isParagraphContinued(prev, line, paragraph, pitchLimit) {
  if (!isStacked(prev, line)) {
    return false;
  }
  const height = getHeight(prev);
  if (getPitch(prev, line) > height * pitchLimit) {
    return false;
  }
  // first line indent; a centered line is indented on both sides
  const isIndented =
    paragraph.length > 1 &&
    line.left - prev.left > height * 0.8 &&
    line.right > prev.right - height;
  return !isIndented;
}
