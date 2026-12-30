import {
  getRecModel,
  getModelFiles,
  parseCharDict,
} from "../src/ocr/paddleModel.js";
import {
  findBoxes,
  getMinAreaBox,
  decodeCtc,
  getBlockedClasses,
  removeRuby,
  removeUnsure,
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

test("Japanese does not take Chinese variants of a kanji", () => {
  const chars = ["絕", "絶", "々", "あ", "A"];
  const blocked = getBlockedClasses(chars, "jpn_vert");
  expect(blocked).toEqual([false, true, false, false, false, false]);
  expect(getBlockedClasses(chars, "chi_tra")).toBeUndefined();
  const data = [0, 0.6, 0.4, 0, 0, 0];
  expect(decodeCtc(data, 1, 6, chars, blocked).text).toBe("絶");
  expect(decodeCtc(data, 1, 6, chars).text).toBe("絕");
});

test("drops the small reading beside a kanji, keeps other small text", () => {
  const texts = (lines) => removeRuby(lines).map(({ text }) => text);
  const base = line("暇だな", 204, 419, 247, 540, true);
  expect(texts([base, line("ひま", 237, 427, 253, 458, true)])).toEqual(["暇だな"]);
  // inside the box of the line it belongs to
  const wide = line("色んなことを", 217, 701, 309, 1017, true);
  expect(texts([wide, line("いろ", 279, 725, 307, 776, true)])).toEqual(["色んなことを"]);
  // above a horizontal line
  const flat = line("赤沢拳心", 0, 20, 160, 60);
  expect(texts([flat, line("あかさわ", 0, 5, 80, 20)])).toEqual(["赤沢拳心"]);
  expect(texts([base, line("だな", 160, 419, 200, 500, true)])).toHaveLength(2);
  expect(texts([base, line("えっ", 300, 427, 316, 458, true)])).toHaveLength(2);
  expect(texts([base, line("だな", 185, 427, 201, 458, true)])).toHaveLength(2);
});

test("keeps an unsure line only beside a sure one", () => {
  const unsure = (...arg) => ({ ...line(...arg), confidence: 64 });
  const kept = removeUnsure([
    line("死んだ後", 40, 10, 60, 110, true),
    unsure("母が", 65, 10, 85, 60, true),
    unsure("x", 15, 10, 35, 30, true),
    unsure("二十", 400, 10, 420, 60, true),
  ]);
  expect(kept.map(({ text }) => text)).toEqual(["死んだ後", "母が"]);
});

test("keeps balloons one below the other apart", () => {
  const blocks = groupLines([
    line("一日中", 40, 10, 60, 70, true),
    line("鍛錬が", 40, 83, 60, 143, true),
  ]);
  expect(blocks).toHaveLength(2);
});
