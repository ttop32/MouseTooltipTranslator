const fs = require("fs");
const path = require("path");
const entry = require("../config/entry.js");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const listFiles = (dir) =>
  fs.readdirSync(path.join(root, dir), { recursive: true }).map(
    (file) => path.posix.join(dir, String(file).replaceAll("\\", "/"))
  );

function getLoadedFiles() {
  const files = [];
  const chrome = JSON.parse(read("public/manifest.json"));
  const firefox = JSON.parse(read("public/manifest.firefox.json"));
  files.push(chrome.background.service_worker, ...firefox.background.scripts);
  for (const { content_scripts } of [chrome, firefox]) {
    content_scripts.forEach(({ js }) => files.push(...js));
  }

  const pages = [
    ...fs.readdirSync(path.join(root, "public")).filter((f) => /\.html$/.test(f)),
    "pdfjs/web/viewer.html",
    "foliate-js/reader.html",
  ];
  for (const page of pages) {
    for (const [, src] of read("public/" + page).matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) {
      files.push(new URL(src, "http://x/" + page).pathname.slice(1));
    }
  }

  for (const file of listFiles("src").filter((f) => /\.(js|vue)$/.test(f))) {
    for (const [, url] of read(file).replace(/\/\/ ?chrome.*/g, "").matchAll(/(?:getURL\(|scriptUrl = )\s*"\/?([^"]+\.js)"/g)) {
      files.push(url);
    }
  }
  return [...new Set(files)];
}

test("every script loaded by name is built or copied", () => {
  const loaded = getLoadedFiles();
  expect(loaded).toEqual(
    expect.arrayContaining(["background.js", "pdfInject.js", "subtitle.js", "googleDocInject.js"])
  );
  const missing = loaded.filter(
    (file) =>
      !(file.replace(/\.js$/, "") in entry) &&
      !fs.existsSync(path.join(root, "public", file))
  );
  expect(missing).toEqual([]);
});

test("every entry exists and is loaded somewhere", () => {
  const loaded = getLoadedFiles();
  for (const name in entry) {
    expect(fs.existsSync(path.join(root, entry[name]))).toBe(true);
    expect(loaded).toContain(name + ".js");
  }
});
