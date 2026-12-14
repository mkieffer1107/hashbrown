import test from "node:test";
import assert from "node:assert/strict";
import { Session, partition } from "../docs/session.js";

const defaults = { seconds: 60, budget: 12, update() {}, finish() {} };

test("auto-stop supports up to 20 minutes without extending the demo", () => {
  for (const seconds of [30, 60, 330, 1170, 1200, 1230]) {
    const run = new Session({ ...defaults, script: "mock", seconds });
    assert.equal(run.duration, Math.min(seconds, 1200) * 1000);
  }
  assert.equal(new Session({ ...defaults, seconds: 1200 }).duration, 5000);
});

test("a replay ignores solo mining settings", () => {
  const replay = new Session({ ...defaults, threads: 2, gpu: true, awake: true });
  assert.equal(replay.threads, 1);
  assert.equal(replay.duration, 5000);
  assert.equal(replay.gpu, false);
  assert.equal(replay.awake, false);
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
