jest.mock("jquery", () => () => {});
jest.mock("webextension-polyfill", () => ({}));
jest.mock("tippy.js", () => ({}));
jest.mock("/src/util", () => ({}));
jest.mock("/src/util/i18n.js", () => ({}));
jest.mock("/src/util/text_util.js", () => ({}));
const {
  filterDuplicateOcr,
  isSamePlace,
  sortReadingOrder,
  removeCjkSpace,
  getTooltipLayer,
} = require("../src/ocr/ocrView.js");
const box = (text, confidence, x0, y0, x1, y1) => ({
  text,
  confidence,
  bbox: { x0, y0, x1, y1 },
});

test("a more confident reading replaces the one at the same place", () => {
  const bubble = box("abcdef", 75, 0, 0, 100, 100);
  const line = box("xyz", 90, 0, 0, 50, 100);
  const worse = box("qqq", 80, 0, 0, 100, 100);
  const far = box("other", 71, 300, 0, 400, 100);
  const history = [];
  expect(filterDuplicateOcr(history, [bubble])).toEqual([bubble]);
  expect(filterDuplicateOcr(history, [line, far])).toEqual([line, far]);
  expect(line.replaces).toEqual([bubble]);
  expect(far.replaces).toEqual([]);
  bubble.isReplaced = true;
  expect(filterDuplicateOcr(history, [worse])).toEqual([]);
  expect(isSamePlace(line.bbox, far.bbox)).toBe(false);
});

test("manga is read from the right within a row, other text from the left", () => {
  const list = [
    box("3", 90, 0, 200, 50, 300),
    box("2", 90, 0, 20, 50, 120),
    box("1", 90, 200, 0, 250, 100),
  ];
  const read = (isRtl) => sortReadingOrder(list, isRtl).map((b) => b.text).join("");
  expect(read(true)).toBe("123");
  expect(read(false)).toBe("213");
});

test("lines of Japanese are joined without a space, other words keep it", () => {
  expect(removeCjkSpace("お化けと ケガ人 どっちだ ？")).toBe("お化けとケガ人どっちだ？");
  expect(removeCjkSpace("I love you")).toBe("I love you");
  expect(removeCjkSpace("그는 어디 있어")).toBe("그는 어디 있어");
});

test("a tooltip goes inside a layer that would cover it, else on body", () => {
  const body = { tag: "body" };
  const node = (parent, style = { position: "static", zIndex: "auto" }) => ({
    parentElement: parent,
    style,
  });
  global.document = { body };
  global.getComputedStyle = (e) => e.style;
  // fixed reader with the max z-index right under body
  const reader = node(body, { position: "fixed", zIndex: "2147483647" });
  expect(getTooltipLayer(node(node(reader)))).toBe(reader);
  // overlay nested in a plain wrapper
  const modal = node(node(body), { position: "absolute", zIndex: "999999" });
  expect(getTooltipLayer(node(node(modal)))).toBe(modal);
  // a low z-index wrapper can not hide it and is left alone
  const card = node(body, { position: "relative", zIndex: "1" });
  expect(getTooltipLayer(node(card))).toBe(body);
  expect(getTooltipLayer(node(body))).toBe(body);
});
