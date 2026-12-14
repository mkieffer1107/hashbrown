import test from "node:test";
import assert from "node:assert/strict";
import { Session, partition } from "../docs/session.js";
import { genesis } from "../docs/bitcoin.js";

const defaults = { seconds: 60, budget: 18, update() {}, finish() {} };

test("warmth presets raise CPU time while keeping GPU batches bounded", t => {
  globalThis.document = { hidden: false };
  t.after(() => { delete globalThis.document; });
  for (const [budget, expected, gpuLimit] of [[8, 8, 1024], [18, 18, 4096], [35, 35, 8192], [90, 35, 8192]]) {
    const run = new Session({ ...defaults, budget, script: "mock", threads: 1, gpu: true });
    const sent = [];
    run.job = genesis;
    run.started = performance.now();
    run.deadline = Date.now() + 10000;
    run.lanes = [false, true].map((gpu, i) => ({
      ...partition(i, 2), gpu, worker: { postMessage: msg => sent.push(msg) },
    }));
    run.next();
    assert.equal(sent[0].budget, expected);
    assert.deepEqual(sent.map(msg => msg.limit), [65536, gpuLimit]);
    assert.ok(sent.every(msg => msg.deadline === run.deadline));
  }
});

test("only foreground Crispy mining dispatches the next batch immediately", async t => {
  globalThis.document = { hidden: false };
  t.after(() => { delete globalThis.document; });
  for (const [budget, script, immediate, hide] of [
    [8, "mock", false], [18, "mock", false], [35, null, false],
    [35, "mock", true, false], [35, "mock", true, true],
  ]) {
    document.hidden = false;
    const run = new Session({ ...defaults, budget, script, threads: 2 });
    t.after(() => run.stop("cleanup"));
    const sent = [];
    run.lanes = Array.from({ length: run.threads }, (_, i) => ({
      ...partition(i, run.threads),
      worker: { postMessage: msg => sent.push(msg), terminate() {} },
    }));
    if (run.demo) await run.newJob();
    else run.job = genesis;
    run.started = performance.now();
    run.refreshAt = run.deadline = Date.now() + 10000;
    run.chancePerHash = 0;
    run.next();
    for (const lane of run.lanes) {
      assert.equal(sent.length, run.threads);
      await run.receive({ count: 1 }, lane);
    }
    assert.equal(sent.length, run.threads * (immediate ? 2 : 1));
    assert.equal(Boolean(run.timer), !immediate);
    if (immediate) {
      assert.equal(sent[2].start, sent[0].start + 1);
      if (hide) document.hidden = true;
      else run.deadline = Date.now();
      for (const lane of run.lanes) await run.receive({ count: 1 }, lane);
      assert.ok(run.controller.signal.aborted);
      assert.equal(sent.length, 4);
    }
    run.stop("Stopped");
  }
});

test("auto-stop supports up to 20 minutes without extending the demo", () => {
  for (const seconds of [30, 60, 330, 1170, 1200, 1230]) {
    const run = new Session({ ...defaults, script: "mock", seconds });
    assert.equal(run.duration, Math.min(seconds, 1200) * 1000);
  }
  assert.equal(new Session({ ...defaults, seconds: 1200 }).duration, 5000);
});

test("mining starts with four threads and respects the user's choice", () => {
  assert.equal(new Session({ ...defaults, script: "mock" }).threads, 4);
  assert.equal(new Session({ ...defaults, script: "mock", threads: 1 }).threads, 1);
});

test("a replay always uses four CPU threads and ignores solo mining settings", () => {
  const replay = new Session({ ...defaults, threads: 2, gpu: true, awake: true });
  assert.equal(replay.threads, 4);
  assert.equal(replay.duration, 5000);
  assert.equal(replay.gpu, false);
  assert.equal(replay.awake, false);
});

test("four demo workers cover exactly 10,000 guesses even if one finishes late", async t => {
  globalThis.document = { hidden: false };
  t.after(() => { delete globalThis.document; });
  let finished;
  const replay = new Session({ ...defaults, finish(run, message, solution) { finished = solution; } });
  const requests = [];
  replay.lanes = Array.from({ length: replay.threads }, () => ({
    worker: { postMessage(msg) { requests.push(msg); }, terminate() {} },
  }));
  await replay.newJob();
  replay.started = performance.now() - replay.duration;
  replay.deadline = Date.now();
  replay.next();
  assert.deepEqual(requests.map(r => r.limit), [2500, 2500, 2500, 2500]);
  assert.ok(requests.every(r => r.budget === 5));
  assert.deepEqual(requests.map(r => r.start), [9999, 7499, 4999, 2499].map(n => genesis.nonce - n));
  await replay.receive({ count: 2500, hash: genesis.hash, nonce: genesis.nonce }, replay.lanes[3]);
  for (const i of [0, 1, 2]) await replay.receive({ count: i === 0 ? 2497 : 2500 }, replay.lanes[i]);
  clearTimeout(replay.timer);
  assert.equal(finished, undefined);
  replay.next();
  assert.deepEqual(requests.slice(4).map(r => r.limit), [3, 0, 0, 0]);
  for (const [i, lane] of replay.lanes.entries()) await replay.receive({ count: requests[i + 4].limit }, lane);
  assert.equal(replay.count, 10000);
  assert.equal(finished.hash, genesis.hash);
});

test("CPU and GPU lanes cover the nonce space without overlaps", () => {
  for (const total of [1, 2, 3, 5, 9]) {
    let next = 0;
    for (let index = 0; index < total; index++) {
      const range = partition(index, total);
      assert.equal(range.start, next);
      assert.ok(range.end > next);
      next = range.end;
    }
    assert.equal(next, 2 ** 32);
  }
});

test("one slice per lane, correct totals and cleanup with simulated workers", async t => {
  globalThis.document = { hidden: false };
  t.after(() => { delete globalThis.document; });
  const run = new Session({ ...defaults, script: "mock", threads: 2, gpu: true });
  const sent = [];
  let stopped = 0;
  run.job = { header: "00".repeat(76), target: "0".repeat(64) };
  run.started = performance.now();
  run.refreshAt = run.deadline = Date.now() + 10000;
  run.chancePerHash = 1e-12;
  run.lanes = [false, false, true].map((gpu, i) => ({
    ...partition(i, 3), gpu,
    worker: { postMessage: msg => sent.push(msg), terminate: () => stopped++ },
  }));
  run.next();
  assert.deepEqual(sent.map(msg => msg.limit), [65536, 65536, 4096]);
  await run.receive({ count: 4096 }, run.lanes[2]);
  await run.receive({ count: 1024 }, run.lanes[1]);
  assert.equal(run.timer, undefined);
  await run.receive({ count: 2048 }, run.lanes[0]);
  assert.ok(run.timer);
  run.stop("Stopped");
  run.stop("Already stopped");
  assert.equal(stopped, 3);
  assert.equal(run.count, 7168);
  assert.deepEqual(run.lanes.map((lane, i) => lane.start - sent[i].start), [2048, 1024, 4096]);
});

test("a late screen wake lock is released even after a stop", async t => {
  let resolveLock, released = 0;
  const promise = new Promise(resolve => { resolveLock = resolve; });
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: () => promise } });
  t.after(() => { delete navigator.wakeLock; });
  const run = new Session({ ...defaults, script: "mock", awake: true });
  const pending = run.keepAwake();
  run.stop("Stopped");
  resolveLock({ release: async () => { released++; } });
  await pending;
  assert.equal(released, 1);
});
