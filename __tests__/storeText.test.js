// the stores reject the whole package when the name is too long in one language
const fs = require("fs");
const path = require("path");

const localeDir = path.join(__dirname, "../public/_locales");
const locales = fs
  .readdirSync(localeDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

test.each(locales)("%s extension name fits the store limit", (locale) => {
  const { appName } = JSON.parse(
    fs.readFileSync(path.join(localeDir, locale, "messages.json"), "utf8")
  );
  expect(appName.message.length).toBeLessThanOrEqual(75);
});
