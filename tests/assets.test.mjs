import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const asset = file => readFileSync(new URL("../docs/" + file, import.meta.url));
const html = asset("index.html").toString();

for (const file of ["style.css", "app.js", "session.js"]) {
  test(file + " has a current cache key", () => {
    const hash = createHash("sha256").update(asset(file)).digest("hex").slice(0, 10);
    const module = file === "session.js";
    const source = module ? asset("app.js").toString() : html;
    const url = (module ? "./" : "") + file + "?v=" + hash;
    assert.ok(source.includes('"' + url + '"'), "Update the URL in docs/" +
      (module ? "app.js" : "index.html") + " to " + url);
  });
}
