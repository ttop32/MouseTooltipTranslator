// webextension-polyfill throws "This script should only be loaded in a browser
// extension" when there is no extension api; the background injects into every
// frame of open tabs after an update, some of which have none, so skip those
// (chrome first: a page element with id="browser" shows up as a global)
if (globalThis.chrome?.runtime?.id || globalThis.browser?.runtime?.id) {
  require("./contentScript.js");
}
