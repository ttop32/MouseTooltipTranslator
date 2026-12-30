jest.mock("jquery", () => () => {});
jest.mock("tippy.js", () => ({}));
jest.mock("/src/util", () => ({}));
jest.mock("/src/util/i18n.js", () => ({}));
jest.mock("/src/util/text_util.js", () => ({}));
const {
  filterDuplicateOcr,
  isSamePlace,
  getConfidence,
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
