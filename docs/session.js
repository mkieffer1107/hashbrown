import { fetchTip, genesis, makeJob, verify } from "./bitcoin.js";

const demoCount = 10000;
const defaultThreads = 4;
const sliceMs = 50;
export const crispyBudget = 35;

const threadLimit = 8;
// Split the nonce space once per header. Workers can process unequal batch
// sizes without ever assigning the same nonce to two different devices.
export function partition(index, total) {
  return {
    start: Math.floor(index * 2 ** 32 / total),
    end: Math.floor((index + 1) * 2 ** 32 / total),
  };
}

// Only the visible page can request a slice. Each worker waits for the next
// request, and the page waits for every result before issuing another batch.
export class Session {
  constructor({ script, seconds, budget, threads = defaultThreads, gpu = false, awake = false, update, finish }) {
    this.script = script;
    this.demo = !script;
    this.duration = this.demo ? 5000 : Math.min(seconds, 20 * 60) * 1000;
    this.budget = Math.min(budget, crispyBudget);
    this.threads = this.demo ? defaultThreads : Math.max(1, Math.min(threadLimit, Math.trunc(threads) || 1));
    this.gpu = !this.demo && gpu;
    this.awake = !this.demo && awake;
    this.screen = "Requesting screen wake";
    this.lanes = [];
    this.update = update;
    this.finish = finish;
    this.controller = new AbortController();
    this.count = 0;
    this.chance = 0;
    this.elapsed = 0;
  }

  async start() {
    try {
      const signal = this.controller.signal;
      await navigator.locks.request("hashbrown-session", { ifAvailable: true }, async lock => {
        if (signal.aborted) return;
        if (!lock) return this.stop("Hash Brown is already running in another tab.");
        if (document.hidden) return this.stop("The page was hidden.");

        this.watchdog = setTimeout(() => this.stop("Start timed out. Try again."), 15000);
        if (this.awake) this.keepAwake();
        const total = this.threads + Number(this.gpu);
        this.pending = total;
        for (let index = 0; index < total; index++) {
          const gpu = index === this.threads;
          const worker = new Worker(new URL(gpu ? "./gpu-worker.js" : "./worker.js?v=89e0762860", import.meta.url), { type: "module" });
          const lane = { worker, gpu };
          this.lanes.push(lane);
          worker.onerror = () => this.stop(gpu ? "GPU unavailable. Turn it off in Settings and try again." :
            "The hash engine could not run. Reload and try again.");
          worker.onmessage = event => this.receive(event.data, lane);
        }
        await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      });
    } catch {
      this.stop("This browser could not start a worker. Try a recent browser over HTTPS.");
    }
  }

  async keepAwake() {
    const signal = this.controller.signal;
    const lost = () => {
      if (signal.aborted) return;
      this.screen = "Screen may sleep";
      this.update(this);
    };
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (signal.aborted) return await lock.release();
      if (lock.released) return lost();
      this.wakeLock = lock;
      lock.addEventListener("release", lost, { once: true });
      this.screen = "Screen awake";
      this.update(this);
    } catch {
      lost();
    }
  }

  async newJob() {
    if (this.demo) {
      this.job = genesis;
      const first = genesis.nonce - demoCount + 1;
      this.lanes.forEach((lane, i) => {
        lane.first = lane.start = first + Math.floor(i * demoCount / this.lanes.length);
        lane.end = first + Math.floor((i + 1) * demoCount / this.lanes.length);
      });
      return;
    }
    const signal = this.controller.signal;
    const tip = await fetchTip(signal);
    this.job = await makeJob(tip, this.script);
    this.lanes.forEach((lane, i) => Object.assign(lane, partition(i, this.lanes.length)));
    this.refreshAt = Date.now() + 15000;
    this.chancePerHash = Number(BigInt("0x" + this.job.target) + 1n) / 2 ** 256;
  }

  async receive(result, lane) {
    if (this.controller.signal.aborted) return;
    try {
      if (result.failed) return this.stop("GPU unavailable. Turn it off in Settings and try again.");
      this.pending--;
      if (result.ready) {
        if (this.pending) return;
        await this.newJob();
        if (this.controller.signal.aborted) return;
        clearTimeout(this.watchdog);
        this.started = performance.now();
        this.deadline = Date.now() + this.duration;
        this.watchdog = setTimeout(() => {
          this.stop(this.demo ? "Demo timed out. Try again." : "Time’s up! No block found.");
        }, this.duration + (this.demo ? 2000 : 0));
        this.update(this);
        this.next();
        return;
      }

      this.count += result.count;
      lane.start += result.count;
      this.elapsed = performance.now() - this.started;
      if (!this.demo) this.chance += result.count * this.chancePerHash;
      if (result.hash && result.hash <= this.job.target) this.candidate = result;
      if (this.pending) return;
      // A slower demo worker may still need to finish its part of the replay.
      if (this.candidate && (!this.demo || this.count === demoCount)) {
        const solution = await verify(this.job, this.candidate.nonce);
        if (solution.hash !== this.candidate.hash || (this.demo && solution.hash !== genesis.hash)) {
          throw new Error("Hash verification failed.");
        }
        this.stop(this.demo ? "Bitcoin’s first block, freshly replayed." : "Block candidate found!", solution);
        return;
      }

      if (this.demo && this.count >= demoCount) throw new Error("The replay failed verification.");
      if (!this.demo && (Date.now() >= this.refreshAt || this.lanes.some(l => l.start >= l.end))) {
        // No hashing while waiting for refreshed work.
        await this.newJob();
        if (this.controller.signal.aborted) return;
      }
      if (!this.lastDraw || this.elapsed - this.lastDraw >= 200) {
        this.update(this);
        this.lastDraw = this.elapsed;
      }
      // Each batch already yields to asynchronous worker messages. Crispy
      // can recheck visibility and the deadline without an extra timer.
      if (!this.demo && this.budget === crispyBudget) return this.next();
      this.timer = setTimeout(() => this.next(), Math.max(0, this.due - performance.now()));
    } catch (error) {
      const message = error instanceof TypeError || error.name === "TimeoutError"
        ? "Lost contact with the Bitcoin network. Try again when online."
        : error.message;
      this.stop(message);
    }
  }

  next() {
    if (this.controller.signal.aborted) return;
    if (document.hidden) return this.stop("Stopped when the page was hidden.");
    if (!this.demo && (Date.now() >= this.deadline || performance.now() - this.started >= this.duration)) {
      return this.stop("Time’s up! No block found.");
    }
    // Pace the replay using elapsed time. It can never try more than 10,000 hashes.
    this.due = performance.now() + sliceMs;
    const progress = Math.min(1, (this.due - this.started) / this.duration);
    this.pending = this.lanes.length;
    for (const lane of this.lanes) {
      const cap = lane.gpu ? (this.budget <= 8 ? 1024 : this.budget <= 18 ? 4096 : 8192) : 65536;
      lane.worker.postMessage({
        header: this.job.header,
        start: lane.start,
        budget: this.demo ? 5 : this.budget,
        limit: this.demo
          ? lane.first + Math.floor(progress * (lane.end - lane.first)) - lane.start
          : Math.min(cap, lane.end - lane.start),
        deadline: this.deadline + (this.demo ? 2000 : 0),
      });
    }
  }

  stop(message, solution) {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    clearTimeout(this.timer);
    clearTimeout(this.watchdog);
    for (const lane of this.lanes) lane.worker.terminate();
    this.wakeLock?.release().catch(() => {});
    if (this.started !== undefined) this.elapsed = performance.now() - this.started;
    this.finish(this, message, solution);
  }
}
