test("fills what old browsers lack", async () => {
  delete Promise.withResolvers;
  delete URL.canParse;
  require("../src/subtitle/polyfill.js");
  const { promise, resolve } = Promise.withResolvers();
  resolve(1);
  expect(await promise).toBe(1);
  expect(URL.canParse("https://a.com/")).toBe(true);
  expect(URL.canParse("/a", "https://a.com")).toBe(true);
  expect(URL.canParse("/a")).toBe(false);
});
