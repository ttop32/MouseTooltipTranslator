import { parseCsv, toAnkiText, toCsv } from "../src/util/csv.js";

test("round trips text with separators, quotes and line breaks", () => {
  const rows = [
    ["sourceText", "targetText"],
    ["I don't know, C#", 'say "hi"'],
    ["line1\nline2", " padded "],
    ["안녕", ""],
  ];
  expect(parseCsv("\uFEFF" + toCsv(rows))).toEqual(rows);
});

test("reads the old export with trailing commas and blank lines", () => {
  expect(parseCsv("a,b\nI don t know  C ,x,\n\n")).toEqual([
    ["a", "b"],
    ["I don t know  C ", "x", ""],
  ]);
});

test("keeps a quote in the middle of an unquoted field", () => {
  expect(parseCsv('5" screen,x')).toEqual([['5" screen', "x"]]);
});

test("writes missing values as empty", () => {
  expect(toCsv([[undefined, null, 0]])).toBe(",,0");
});

test("anki file puts the original text first and keeps tabs and line breaks in a cell", () => {
  const lines = toAnkiText([
    { sourceText: 'say "hi"', targetText: "a\tb\nc", dict: null, group: "My Words" },
  ]);
  expect(lines).toBe(
    [
      "#separator:tab",
      "#html:false",
      "#columns:Source\tTranslation\tDictionary\tTags",
      "#tags column:4",
      '"say ""hi"""\t"a\tb\nc"\t""\t"My_Words"',
    ].join("\n")
  );
});
