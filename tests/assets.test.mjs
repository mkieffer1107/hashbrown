import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const asset = file => readFileSync(new URL("../docs/" + file, import.meta.url));
const html = asset("index.html").toString();

for (const file of ["style.css", "app.js"]) {
  test(file + " has a current cache key", () => {
    const hash = createHash("sha256").update(asset(file)).digest("hex").slice(0, 10);
    const url = file + "?v=" + hash;
    assert.ok(html.includes('"' + url + '"'), "Update the URL in docs/index.html to " + url);
  });
}
