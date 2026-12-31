// Entry shim so `node --test tests/` works on this Node build, which treats
// the directory argument as a module instead of recursing into it.
// It loads every *.test.mjs and *.test.js file in this folder.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

for (const file of fs.readdirSync(__dirname).filter((f) => f.endsWith(".test.mjs") || f.endsWith(".test.js")).sort()) {
  import(pathToFileURL(path.join(__dirname, file)).href);
}
