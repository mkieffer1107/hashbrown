import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { payoutScript } from "../docs/address.js";
import { decodeBits, genesis, little, makeJob, retarget, verify } from "../docs/bitcoin.js";

const sha = input => createHash("sha256").update(input).digest();
const double = input => sha(sha(Buffer.from(input, "hex")));
const code = await readFile(new URL("../docs/engine.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(code);
const engine = instance.exports;

function scan(header, start, count) {
  new Uint8Array(engine.memory.buffer, engine.header.value, 76).set(Buffer.from(header, "hex"));
  engine.prepare();
  const nonce = engine.scan(start, count) >>> 0;
  const hash = Buffer.from(engine.memory.buffer, engine.best.value, 32).toString("hex");
  return { nonce, hash };
}

test("the 10,000-hash replay finds the exact genesis block", async () => {
  const winner = scan(genesis.header, genesis.nonce - 9999, 10000);
  assert.deepEqual(winner, { hash: genesis.hash, nonce: genesis.nonce });
  assert.deepEqual(await verify(genesis, winner.nonce), { hash: genesis.hash, block: null });
  await assert.rejects(verify(genesis, winner.nonce - 1));
});

test("WASM picks the numerical minimum including across signed nonce boundaries", () => {
  for (const start of [0, 0x7ffffff0, 0xffffffc0]) {
    const guesses = Array.from({ length: 64 }, (_, i) => {
      const nonce = start + i;
      const encoded = Buffer.alloc(4);
      encoded.writeUInt32LE(nonce);
      const hash = double(genesis.header + encoded.toString("hex")).reverse().toString("hex");
      return { nonce, hash };
    });
    const expected = guesses.reduce((a, b) => a.hash < b.hash ? a : b);
    assert.deepEqual(scan(genesis.header, start, guesses.length), expected);
  }
});

const segwit = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const taproot = "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0";

test("the optional payout shortcut matches Bitcoin Core's genesis public key", async () => {
  const html = await readFile(new URL("../docs/index.html", import.meta.url), "utf8");
  const address = html.match(/id="genesis" data-address="([^"]+)"/)[1];
  // genesisOutputScript in bitcoin/bitcoin, src/kernel/chainparams.cpp
  const key = Buffer.from("04678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb6" +
    "49f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5f", "hex");
  const hash = createHash("ripemd160").update(sha(key)).digest("hex");
  assert.equal(await payoutScript(address), "76a914" + hash + "88ac");
});

test("receiving addresses produce the expected scriptPubKeys", async () => {
  assert.equal(await payoutScript(segwit), "0014751e76e8199196d454941c45d1b3a323f1433bd6");
  assert.equal(await payoutScript(taproot.toUpperCase()),
    "512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798");
  assert.equal(await payoutScript("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"),
    "76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac");
  assert.equal(await payoutScript("3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"),
    "a914b472a266d0bd89c13706a4132ccfb16f7c3b9fcb87");
});

test("bad checksums, mixed case, invalid encodings and testnet are rejected", async () => {
  for (const address of ["", "tb" + segwit.slice(2), "bC" + segwit.slice(2),
    segwit.slice(0, -1) + "x", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb",
    "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd",
    "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn"]) {
    await assert.rejects(payoutScript(address));
  }
});

test("difficulty retarget uses mainnet limits, clamping and compact rounding", () => {
  const twoWeeks = 1209600;
  assert.equal(retarget("1d00ffff", twoWeeks * 3), "1d00ffff");
  assert.equal(retarget("17021709", twoWeeks), "17021709");
  assert.equal(retarget("17021709", 1), "170085c2");
  assert.equal(retarget("17021709", twoWeeks * 9), "17085c24");
  assert.equal(decodeBits("17021709").toString(16).padStart(64, "0"),
    "0000000000000000000217090000000000000000000000000000000000000000");
  assert.throws(() => decodeBits("17821709"));
});

test("candidate pays only the user, commits to the coinbase and supports full serialization", async () => {
  const tip = {
    blocks: 980085, mediantime: 1797220615, bits: "17021709",
    bestblockhash: "0000000000000000000100e5cde4df58203fffd8e93669a941d4ed91e10b6c76",
  };
  const script = await payoutScript(segwit);
  const job = await makeJob(tip, script, tip.mediantime);
  const coinbase = Buffer.from(job.coinbase, "hex");
  assert.equal(coinbase.readUInt32LE(0), 2);
  assert.equal(coinbase[4], 1);
  assert.equal(coinbase[42], 3);
  assert.equal(coinbase.readUIntLE(43, 3), tip.blocks + 1);
  const output = 42 + coinbase[41] + 4;
  assert.equal(coinbase[output], 1);
  assert.equal(coinbase.readBigUInt64LE(output + 1), 312500000n);
  assert.equal(coinbase[output + 9], 22);
  assert.equal(coinbase.subarray(output + 10).toString("hex"), script + "00000000");
  const header = Buffer.from(job.header, "hex");
  assert.equal(header.length, 76);
  assert.equal(header.subarray(4, 36).reverse().toString("hex"), tip.bestblockhash);
  assert.deepEqual(header.subarray(36, 68), double(job.coinbase));
  assert.equal(header.readUInt32LE(68), tip.mediantime + 1);
  assert.equal(header.readUInt32LE(72), parseInt(tip.bits, 16));
  const result = scan(job.header, 0, 1);
  assert.equal(result.hash, double(job.header + "00000000").reverse().toString("hex"));
  await assert.rejects(verify(job, 0));
  const solved = await verify({ ...job, target: result.hash }, 0);
  assert.equal(solved.block, job.header + little(0) + "01" + job.coinbase);
  assert.notEqual((await makeJob(tip, script)).header, job.header);
});
