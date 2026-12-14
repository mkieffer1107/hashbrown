import { genesis, hex } from "./bitcoin.js";

const cap = 8192;
const failed = () => self.postMessage({ failed: true });

async function setup() {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter || adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter) return failed();
  const device = await adapter.requestDevice();
  device.lost.then(failed);
  device.addEventListener("uncapturederror", failed);
  const source = await fetch("./scan.wgsl");
  if (!source.ok) return failed();
  const module = device.createShaderModule({ code: await source.text() });
  const pipeline = await device.createComputePipelineAsync({
    layout: "auto", compute: { module, entryPoint: "scan" },
  });
  // Header, start, count and the SHA-256 round constants.
  const words = new Uint32Array(21 + 64);
  words.set([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
    0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
    0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
    0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
    0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ], 21);
  const input = device.createBuffer({ size: words.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const output = device.createBuffer({ size: cap * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const staging = device.createBuffer({ size: cap * 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [input, output].map((buffer, binding) => ({ binding, resource: { buffer } })),
  });

  // Exactly one dispatch per foreground request. No autonomous work queue.
  async function scan(header, start, count) {
    for (let i = 0; i < 19; i++) words[i] = parseInt(header.slice(i * 8, i * 8 + 8), 16);
    words[19] = start;
    words[20] = count;
    device.queue.writeBuffer(input, 0, words);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
    encoder.copyBufferToBuffer(output, 0, staging, 0, count * 32);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ, 0, count * 32);
    try {
      const bytes = new Uint8Array(staging.getMappedRange(0, count * 32));
      let best = 0;
      for (let pos = 32; pos < bytes.length; pos += 32) {
        for (let i = 0; i < 32; i++) {
          if (bytes[pos + i] === bytes[best + i]) continue;
          if (bytes[pos + i] < bytes[best + i]) best = pos;
          break;
        }
      }
      return { count, nonce: start + best / 32, hash: hex(bytes.subarray(best, best + 32)) };
    } finally {
      staging.unmap();
    }
  }

  // Reject unsupported drivers or an incorrect shader before counting any work.
  const check = await scan(genesis.header, genesis.nonce - 7, 16);
  if (check.hash !== genesis.hash || check.nonce !== genesis.nonce) return failed();
  self.onmessage = async ({ data: { header, start, limit, deadline } }) => {
    if (Date.now() >= deadline) return self.postMessage({ count: 0 });
    try {
      self.postMessage(await scan(header, start, Math.min(limit, cap, 2 ** 32 - start)));
    } catch {
      failed();
    }
  };
  self.postMessage({ ready: true });
}

setup().catch(failed);
