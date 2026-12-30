import TextUtil from "/src/util/text_util.js";
import { groupPdfParagraphs, joinPdfText } from "/src/util/pdf_text.js";
import { buildMatcher } from "/src/event/savedHighlight.js";

const line = (text, left, top, width = 200, height = 10) => ({
  text,
  left,
  right: left + width,
  top,
  bottom: top + height,
});
const group = (items) =>
  groupPdfParagraphs(items).map((list) => list.map((item) => item.text).join(" "));
const findAll = (words, text) =>
  [...text.matchAll(buildMatcher(new Map(words.map((w) => [w, 1]))))].map(
    (m) => m.index
  );

describe("filterEmoji", () => {
  test("keeps punctuation, currency and joiners of normal words", () => {
    for (const text of ["it’s “ok” – €5…", "a × b ≤ c, x² ™ ©", "നന്\u200Dമ", "12 #3 *"]) {
      expect(TextUtil.filterEmoji(text)).toBe(text);
    }
  });
  test("removes emoji sequences and symbols", () => {
    expect(TextUtil.filterEmoji("a👩🏽‍💻b❤️c🇰🇷d1️⃣e→f★g")).toBe("abcd1efg");
  });
});

describe("filterWord", () => {
  test("limit can be raised for reading", () => {
    const text = "word ".repeat(300).trim();
    expect(TextUtil.filterWord(text)).toBe("");
    expect(TextUtil.filterWord(text, 5000)).toBe(text);
  });
});

describe("pdf paragraphs", () => {
  test("joins wrapped lines and splits on a gap", () => {
    expect(
      group([line("a1", 0, 0), line("a2", 0, 12), line("a3", 0, 24, 80), line("b1", 0, 48), line("b2", 0, 60)])
    ).toEqual(["a1 a2 a3", "b1 b2"]);
  });
  test("never crosses columns", () => {
    expect(
      group([line("l1", 0, 0), line("l2", 0, 12), line("r1", 240, 0), line("r2", 240, 12)])
    ).toEqual(["l1 l2", "r1 r2"]);
    expect(
      group([line("l1", 0, 0), line("r1", 240, 0), line("l2", 0, 12), line("r2", 240, 12)])
    ).toEqual(["l1", "r1", "l2", "r2"]);
  });
  test("splits on first line indent and on another font size", () => {
    expect(
      group([line("t", 0, 0, 200, 18), line("a1", 0, 24), line("a2", 0, 36), line("b1", 12, 48, 188), line("b2", 0, 60)])
    ).toEqual(["t", "a1 a2", "b1 b2"]);
  });
  test("keeps parts of one line together", () => {
    expect(
      group([line("a", 0, 0, 50), line("b", 52, 0, 50), line("2", 102, -3, 4, 6), line("c", 0, 12)])
    ).toEqual(["a b 2 c"]);
  });
  test("joins text", () => {
    expect(joinPdfText("trans-", "lation")).toBe("translation");
    expect(joinPdfText("one", "two")).toBe("one two");
    expect(joinPdfText("日本", "語")).toBe("日本語");
    expect(joinPdfText("A-", "Bomb")).toBe("A- Bomb");
  });
});

describe("saved word matcher", () => {
  test("matches whole words, but any position in unspaced scripts", () => {
    expect(findAll(["art"], "start art party ART")).toEqual([6, 16]);
    expect(findAll(["猫"], "黒猫です")).toEqual([1]);
    expect(findAll(["사과"], "사과를 먹다")).toEqual([0]);
  });
});
