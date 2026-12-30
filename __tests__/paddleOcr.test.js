import {
  getRecModel,
  getModelFiles,
  parseCharDict,
} from "../src/ocr/paddleModel.js";
import {
  findBoxes,
  getMinAreaBox,
  decodeCtc,
  groupLines,
} from "../src/ocr/paddleText.js";
import { ocrLangList } from "../src/util/lang.js";

const line = (text, x0, y0, x1, y1, vertical = false) => ({
  text,
  confidence: 90,
  bbox: { x0, y0, x1, y1 },
  vertical,
});

test("maps ocr languages to models, others stay on tesseract", () => {
  expect(getRecModel("jpn_vert")).toBe("PP-OCRv6_small_rec");
  expect(getRecModel("kor")).toBe("korean_PP-OCRv5_mobile_rec");
  expect(getRecModel("vie")).toBeUndefined();
  for (const lang of Object.values(ocrLangList)) {
    const name = getRecModel(lang);
    if (!name) continue;
    for (const { url, size, hash } of getModelFiles(name)) {
      expect(url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
      expect(size).toBeGreaterThan(0);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    }
  }
});

test("reads the dictionary with quoted and wide space entries", () => {
  const yml =
    "PostProcess:\n  character_dict:\n  - \u3000\n  - ''''\n  - '#'\n  - \\\n  - a\n";
  expect(parseCharDict(yml)).toEqual(["\u3000", "'", "#", "\\", "a", " "]);
});

test("finds a text region and grows it", () => {
  const map = new Float32Array(40 * 20);
  for (let y = 5; y < 10; y++) map.fill(0.9, y * 40 + 10, y * 40 + 31);
  map[0] = 0.9; // noise
  const option = { thresh: 0.2, boxThresh: 0.45, unclipRatio: 1.5 };
  const boxes = findBoxes(map, 40, 20, option);
  expect(boxes).toHaveLength(1);
  expect(boxes[0]).toMatchObject({ cx: 20, cy: 7, angle: 0, w: 25, h: 9 });
});

test("measures a rotated box", () => {
  const box = getMinAreaBox([[0, 0], [40, 30], [37, 34], [-3, 4]]);
  expect(box.angle).toBeCloseTo(Math.atan(0.75));
  expect(box.w).toBeCloseTo(50);
  expect(box.h).toBeCloseTo(5);
});

test("decodes ctc output, repeated and blank steps are dropped", () => {
  const steps = [1, 1, 0, 1, 2];
  const data = steps.flatMap((best) => [0, 1, 2].map((i) => +(i === best)));
  expect(decodeCtc(data, 5, 3, ["a", "b"])).toEqual({
    text: "aab",
    confidence: 100,
  });
});

test("joins the lines of a balloon and keeps balloons apart", () => {
  const blocks = groupLines([
    line("ARE YOU?", 10, 40, 110, 60),
    line("HELLO", 10, 10, 60, 30),
    line("JOE", 70, 11, 110, 31),
    line("BYE", 10, 300, 110, 320),
  ]);
  expect(blocks.map(({ text }) => text)).toEqual(["HELLO JOE\nARE YOU?", "BYE"]);
  expect(blocks[0].bbox).toEqual({ x0: 10, y0: 10, x1: 110, y1: 60 });
});

test("reads vertical columns from right to left", () => {
  const [block] = groupLines([
    line("いるんだ", 10, 10, 30, 110, true),
    line("何をして", 40, 10, 60, 110, true),
  ]);
  expect(block.text).toBe("何をして\nいるんだ");
});
