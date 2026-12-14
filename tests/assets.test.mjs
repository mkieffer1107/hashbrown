import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const asset = file => readFileSync(new URL("../docs/" + file, import.meta.url));
for (const [file, parent] of [
  ["worker.js", "session.js"], ["session.js", "app.js"],
  ["app.js", "index.html"], ["style.css", "index.html"],
]) {
  test(file + " has a current cache key", () => {
    const hash = createHash("sha256").update(asset(file)).digest("hex").slice(0, 10);
    const source = asset(parent).toString();
    const url = (parent === "index.html" ? "" : "./") + file + "?v=" + hash;
    assert.ok(source.includes('"' + url + '"'), "Update the URL in docs/" + parent + " to " + url);
  });
}
