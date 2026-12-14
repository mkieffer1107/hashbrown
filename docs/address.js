import { bytes, hex, little, sha256d } from "./bitcoin.js";

const base58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const bech32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function invalid() {
  throw new Error("Check the address. Use a mainnet address starting with bc1q, bc1p, 1 or 3.");
}

async function legacyScript(address) {
  if (address.length < 26 || address.length > 35) invalid();
  let n = 0n;
  for (const char of address) {
    const digit = base58.indexOf(char);
    if (digit < 0) invalid();
    n = n * 58n + BigInt(digit);
  }
  let raw = n.toString(16);
  if (raw.length % 2) raw = "0" + raw;
  raw = "00".repeat(address.match(/^1*/)[0].length) + raw;
  if (raw.length !== 50) invalid();
  const checksum = await sha256d(bytes(raw.slice(0, 42)));
  if (hex(checksum.slice(0, 4)) !== raw.slice(42)) invalid();
  const key = raw.slice(2, 42);
  if (raw.startsWith("00")) return "76a914" + key + "88ac";
  if (raw.startsWith("05")) return "a914" + key + "87";
  invalid();
}

// BIP173 / BIP350. Only native SegWit v0 and Taproot are supported.
function witnessScript(address) {
  const lower = address.toLowerCase();
  if (address !== lower && address !== address.toUpperCase()) invalid();
  if (address.length !== 42 && address.length !== 62) invalid();
  const words = Array.from(lower.slice(3), ch => bech32.indexOf(ch));
  const version = words[0];
  if (words.includes(-1) || version > 1) invalid();

  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let check = 1;
  // Expanded HRP for mainnet "bc".
  for (const word of [3, 3, 0, 2, 3, ...words]) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ word;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) check ^= generators[i];
    }
  }
  if (check !== (version === 0 ? 1 : 0x2bc830a3)) invalid();

  let buffer = 0;
  let bits = 0;
  const program = [];
  for (const word of words.slice(1, -6)) {
    buffer = (buffer << 5) | word;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      program.push((buffer >>> bits) & 255);
    }
  }
  if (bits >= 5 || (buffer & ((1 << bits) - 1))) invalid();
  if (program.length !== 32 && !(version === 0 && program.length === 20)) invalid();
  return (version === 0 ? "00" : "51") + little(program.length, 1) + hex(program);
}

export async function payoutScript(address) {
  if (/^bc1/i.test(address)) return witnessScript(address);
  if (/^[13]/.test(address)) return legacyScript(address);
  invalid();
}
