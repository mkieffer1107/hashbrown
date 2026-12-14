// Byte strings are hex. Hashes and targets are displayed most significant byte
// first, while block fields use Bitcoin's wire order.
export function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export function bytes(value) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error("Invalid hex data.");
  return Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
}

function reverse(value) {
  return hex(bytes(value).reverse());
}

export function little(value, size = 4) {
  return reverse(value.toString(16).padStart(size * 2, "0"));
}

export async function sha256d(input) {
  const first = await crypto.subtle.digest("SHA-256", input);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", first));
}

const difficultyOne = 0xffffn << 208n;

export function decodeBits(bits) {
  if (!/^[a-f0-9]{8}$/.test(bits)) throw new Error("Invalid difficulty.");
  const exponent = parseInt(bits.slice(0, 2), 16);
  const mantissa = parseInt(bits.slice(2), 16);
  const target = BigInt(mantissa) << BigInt((exponent - 3) * 8);
  if (mantissa >= 0x800000 || target <= 0n || target > difficultyOne) {
    throw new Error("Invalid target.");
  }
  return target;
}

// Every 2016th mainnet block uses a new difficulty, rounded down to
// the compact format's most significant three bytes (including sign bit).
export function retarget(bits, elapsed) {
  const period = 14 * 86400;
  const capped = Math.min(period * 4, Math.max(period / 4, elapsed));
  const target = decodeBits(bits) * BigInt(capped) / BigInt(period);
  if (target >= difficultyOne) return "1d00ffff";
  let mantissa = target.toString(16);
  if (mantissa.length % 2) mantissa = "0" + mantissa;
  if (parseInt(mantissa.slice(0, 2), 16) >= 128) mantissa = "00" + mantissa;
  return little(mantissa.length / 2, 1) + mantissa.slice(0, 6).padEnd(6, "0");
}

export const genesis = {
  height: 0,
  header: "01000000" + "00".repeat(32) +
    "3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a" +
    "29ab5f49ffff001d",
  target: decodeBits("1d00ffff").toString(16).padStart(64, "0"),
  nonce: 2083236893,
  hash: "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f",
};

function push(data) {
  return little(data.length / 2, 1) + data;
}

export async function makeJob(tip, script, time = Math.floor(Date.now() / 1000)) {
  const height = tip.blocks + 1;
  // BIP34 requires a minimally encoded positive script number.
  let heightBytes = height.toString(16);
  if (heightBytes.length % 2) heightBytes = "0" + heightBytes;
  if (parseInt(heightBytes.slice(0, 2), 16) >= 128) heightBytes = "00" + heightBytes;
  const entropy = crypto.getRandomValues(new Uint8Array(12));
  const tag = hex(new TextEncoder().encode("/Hash Brown/"));
  const scriptSig = push(reverse(heightBytes)) + push(tag + hex(entropy));
  const subsidy = 5000000000n >> BigInt(Math.floor(height / 210000));
  // One coinbase, no mempool transactions, no witness data or fees.
  const coinbase = "02000000" + "01" + "00".repeat(32) + "ffffffff" +
    push(scriptSig) + "ffffffff" + "01" + little(subsidy, 8) + push(script) + "00000000";

  const merkleRoot = hex(await sha256d(bytes(coinbase)));
  const stamp = Math.max(time, tip.mediantime + 1);
  const header = "00000020" + reverse(tip.bestblockhash) + merkleRoot +
    little(stamp) + reverse(tip.bits);
  const target = decodeBits(tip.bits).toString(16).padStart(64, "0");
  return { height, header, coinbase, target };
}

export async function verify(job, nonce) {
  const header = job.header + little(nonce);
  const hash = hex((await sha256d(bytes(header))).reverse());
  if (header.length !== 160 || hash > job.target) {
    throw new Error("Hash verification failed. The session has stopped.");
  }
  return { hash, block: job.coinbase ? header + "01" + job.coinbase : null };
}

export async function rpc(method, params, signal) {
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch("https://bitcoin-rpc.publicnode.com/", {
    method: "POST",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error("PublicNode is unavailable. Try again later.");
  const data = await response.json();
  if (data.error || data.id !== 1 || !("result" in data)) {
    throw new Error("PublicNode could not complete the request.");
  }
  return data.result;
}

export async function fetchTip(signal) {
  const tip = await rpc("getblockchaininfo", [], signal);
  const now = Date.now() / 1000;
  if (tip.chain !== "main" || tip.initialblockdownload !== false ||
      !Number.isSafeInteger(tip.blocks) || tip.blocks < 840000 || tip.blocks !== tip.headers ||
      !/^[0-9a-f]{64}$/.test(tip.bestblockhash) ||
      !Number.isSafeInteger(tip.mediantime) || !Number.isSafeInteger(tip.time) ||
      tip.time < now - 3 * 3600 || tip.time > now + 2 * 3600 || tip.mediantime > now + 2 * 3600) {
    throw new Error("No fresh Bitcoin tip. Check your clock and try again.");
  }
  if (!tip.bits) {
    const header = await rpc("getblockheader", [tip.bestblockhash], signal);
    tip.bits = header.bits;
  }
  if ((tip.blocks + 1) % 2016 === 0) {
    const firstHash = await rpc("getblockhash", [tip.blocks - 2015], signal);
    const first = await rpc("getblockheader", [firstHash], signal);
    tip.bits = retarget(tip.bits, tip.time - first.time);
  }
  return tip;
}
