jest.mock("jquery", () => () => {});
jest.mock("tippy.js", () => ({}));
jest.mock("/src/util", () => ({}));
jest.mock("/src/util/i18n.js", () => ({}));
jest.mock("/src/util/text_util.js", () => ({}));
const {
  filterDuplicateOcr,
  isSamePlace,
  getConfidence,
  getFreeOffset,
  sortReadingOrder,
  removeCjkSpace,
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

test("confidence is weighted by text length", () => {
  const blocks = [{ text: "a", confidence: 0 }, { text: "abc", confidence: 80 }];
  expect(getConfidence({ ocrData: [{ data: { blocks } }] })).toBe(60);
  expect(getConfidence({ ocrData: [] })).toBe(0);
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

test("a translation moves off the ones already shown, but not far away", () => {
  const at = (x, y) => ({ x, y, width: 100, height: 40 });
  expect(getFreeOffset(at(0, 0), [])).toBe(0);
  expect(getFreeOffset(at(0, 0), [at(100, 0)])).toBe(0);
  expect(getFreeOffset(at(0, 30), [at(50, 0)])).toBe(10);
  expect(getFreeOffset(at(0, 0), [at(0, 0), at(0, 40), at(0, -40), at(0, 80), at(0, -80)])).toBe(0);
});

test("lines of Japanese are joined without a space, other words keep it", () => {
  expect(removeCjkSpace("お化けと ケガ人 どっちだ ？")).toBe("お化けとケガ人どっちだ？");
  expect(removeCjkSpace("I love you")).toBe("I love you");
  expect(removeCjkSpace("그는 어디 있어")).toBe("그는 어디 있어");
});
