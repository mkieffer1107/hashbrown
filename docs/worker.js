import { bytes, hex } from "./bitcoin.js";

const response = await fetch("./engine.wasm");
if (!response.ok) throw new Error("Hash engine unavailable");
const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
const engine = instance.exports;
const input = new Uint8Array(engine.memory.buffer, engine.header.value, 76);
const digest = new Uint8Array(engine.memory.buffer, engine.best.value, 32);
let currentHeader;

// The page requests one short slice at a time. The worker has no timer,
// persistent loop, or ability to initiate another slice.
self.onmessage = ({ data }) => {
  const { header, start, limit, budget, deadline } = data;
  if (currentHeader !== header) {
    input.set(bytes(header));
    engine.prepare();
    currentHeader = header;
  }
  const until = performance.now() + Math.min(budget, 24);
  let count = 0;
  let hash = null;
  let nonce = 0;
  const max = Math.min(limit, 65536, 2 ** 32 - start);
  while (count < max && performance.now() < until && Date.now() < deadline) {
    const size = Math.min(max - count, 1024);
    const candidate = engine.scan(start + count, size) >>> 0;
    const candidateHash = hex(digest);
    if (hash === null || candidateHash < hash) {
      hash = candidateHash;
      nonce = candidate;
    }
    count += size;
  }
  self.postMessage({ count, hash, nonce });
};
self.postMessage({ ready: true });
