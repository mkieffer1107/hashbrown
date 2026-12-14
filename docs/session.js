import { fetchTip, genesis, makeJob, verify } from "./bitcoin.js";

const demoCount = 10000;
const sliceMs = 50;

// All work is requested by the visible page. At most one message can be in
// flight. A suspended page cannot leave a worker running independently.
export class Session {
  constructor({ script, seconds, budget, update, finish }) {
    this.script = script;
    this.demo = !script;
    this.duration = this.demo ? 5000 : Math.min(seconds, 300) * 1000;
    this.budget = Math.min(budget, 24);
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
        this.worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
        this.worker.onerror = () => this.stop("The hash engine could not run. Reload and try again.");
        this.worker.onmessage = event => this.receive(event.data);
        await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      });
    } catch {
      this.stop("This browser could not start a worker. Try a recent browser over HTTPS.");
    }
  }

  async newJob() {
    if (this.demo) {
      this.job = genesis;
      this.startNonce = genesis.nonce - demoCount + 1;
      return;
    }
    const signal = this.controller.signal;
    const tip = await fetchTip(signal);
    this.job = await makeJob(tip, this.script);
    this.startNonce = 0;
    this.refreshAt = Date.now() + 15000;
    this.chancePerHash = Number(BigInt("0x" + this.job.target) + 1n) / 2 ** 256;
  }

  async receive(result) {
    if (this.controller.signal.aborted) return;
    try {
      if (result.ready) {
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
      this.startNonce += result.count;
      this.elapsed = performance.now() - this.started;
      if (!this.demo) this.chance += result.count * this.chancePerHash;
      if (result.hash && result.hash <= this.job.target) {
        const solution = await verify(this.job, result.nonce);
        if (solution.hash !== result.hash || (this.demo && solution.hash !== genesis.hash)) {
          throw new Error("Hash verification failed.");
        }
        this.stop(this.demo ? "Bitcoin’s first block, freshly replayed." : "Block candidate found!", solution);
        return;
      }

      if (this.demo && this.count >= demoCount) throw new Error("The replay failed verification.");
      if (!this.demo && (Date.now() >= this.refreshAt || this.startNonce >= 2 ** 32)) {
        // No hashing while waiting for refreshed work.
        await this.newJob();
        if (this.controller.signal.aborted) return;
      }
      if (!this.lastDraw || this.elapsed - this.lastDraw >= 200) {
        this.update(this);
        this.lastDraw = this.elapsed;
      }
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
    this.worker.postMessage({
      header: this.job.header,
      start: this.startNonce,
      budget: this.demo ? 5 : this.budget,
      limit: this.demo ? Math.ceil(progress * demoCount) - this.count : 65536,
      deadline: this.deadline + (this.demo ? 2000 : 0),
    });
  }

  stop(message, solution) {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    clearTimeout(this.timer);
    clearTimeout(this.watchdog);
    this.worker?.terminate();
    if (this.started !== undefined) this.elapsed = performance.now() - this.started;
    this.finish(this, message, solution);
  }
}
