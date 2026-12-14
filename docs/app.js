import { payoutScript } from "./address.js";
import { rpc } from "./bitcoin.js";
import { Session } from "./session.js";

const get = id => document.getElementById(id);
const selectedSeconds = () => Number(document.querySelector("[name=duration]:checked").value);
const formatter = new Intl.NumberFormat("en-US");
const formatOdds = new Intl.NumberFormat("en-US", {
  notation: "compact", compactDisplay: "long", maximumSignificantDigits: 3,
});
let active;
let blockUrl;

function displayTime(ms) {
  const total = Math.ceil(Math.max(ms, 0) / 1000);
  return [Math.floor(total / 60), total % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function speed(rate) {
  if (rate >= 1e6) return (rate / 1e6).toFixed(2) + " MH/s";
  if (rate >= 1e3) return (rate / 1e3).toFixed(1) + " kH/s";
  return Math.round(rate) + " H/s";
}

function odds(chance) {
  if (!chance) return "—";
  const tries = 1 / chance;
  if (tries >= 1e18) return "1 in " + Number((tries / 1e18).toPrecision(3)) + " quintillion";
  if (tries >= 1e15) return "1 in " + Number((tries / 1e15).toPrecision(3)) + " quadrillion";
  return "1 in " + formatOdds.format(tries);
}

function draw(run) {
  get("count").textContent = formatter.format(run.count);
  get("speed").textContent = run.elapsed < 100 ? "—" : speed(run.count * 1000 / run.elapsed);
  get("counter").textContent = displayTime(run.duration - run.elapsed);
  get("odds-row").hidden = run.demo;
  get("odds").textContent = odds(run.chance);
  if (run.job && !run.demo) get("status").textContent = "Solo mining block #" + formatter.format(run.job.height);
}

async function submit(solution) {
  get("action").disabled = true;
  get("solution").hidden = false;
  blockUrl = URL.createObjectURL(new Blob([solution.block], { type: "text/plain" }));
  get("download").href = blockUrl;
  get("explore").href = "https://mempool.space/block/" + solution.hash;
  get("note").textContent = "Submitting your block to PublicNode…";
  try {
    const result = await rpc("submitblock", [solution.block]);
    get("note").textContent = result === null
      ? "Node accepted the block. Check the explorer for confirmations."
      : "The node rejected this block. Save the hex to inspect it.";
  } catch {
    get("note").textContent = "Submission unconfirmed. Save the hex and submit it with Bitcoin Core immediately.";
  } finally {
    get("action").disabled = false;
  }
}

function finish(run, message, solution) {
  active = null;
  document.body.classList.remove("cooking");
  draw(run);
  get("headline").textContent = solution ? "Order up!" : "Griddle off";
  get("status").textContent = message;
  get("counter-label").textContent = "Elapsed";
  get("counter").textContent = displayTime(Math.round(run.elapsed / 1000) * 1000);
  get("note").textContent = run.demo ? "Demo only · No payout" : "";
  if (solution?.block) submit(solution);
  else if (solution) get("note").textContent = "Winning nonce 2,083,236,893 · Demo only";
  get("action").textContent = "Back to menu";
  get("headline").focus({ preventScroll: true });
}

function begin(script) {
  if (active || document.hidden) return;
  get("setup").hidden = true;
  get("session").hidden = false;
  get("solution").hidden = true;
  get("headline").textContent = script ? "Now cooking" : "Demo run";
  get("status").textContent = script ? "Getting the latest Bitcoin block…" : "Replaying Bitcoin’s first block";
  get("counter-label").textContent = "Time left";
  get("note").textContent = script ? "Stop if your device feels hot." : "10,000 hashes · No payout";
  get("action").textContent = script ? "Stop mining" : "Stop demo";
  get("action").focus({ preventScroll: true });
  document.body.classList.add("cooking");
  active = new Session({
    script,
    seconds: selectedSeconds(),
    budget: Number(document.querySelector("[name=heat]:checked").value),
    update: draw,
    finish,
  });
  draw(active);
  get("action").scrollIntoView({ block: "nearest" });
  active.start();
}

get("configure").onclick = () => {
  const minutes = selectedSeconds() / 60;
  const percent = Number(document.querySelector("[name=heat]:checked").value) * 2;
  get("terms").textContent = "Mine Bitcoin for up to " + minutes + (minutes === 1 ? " minute" : " minutes") +
    " at about " + percent + "% of one CPU core. The chance of a payout is vanishingly small.";
  get("error").hidden = true;
  get("confirm").showModal();
};

get("payout").onsubmit = async event => {
  event.preventDefault();
  const address = get("address").value.trim();
  get("start").disabled = true;
  try {
    const script = await payoutScript(address);
    if (!get("confirm").open || get("address").value.trim() !== address) return;
    get("confirm").close();
    begin(script);
  } catch (error) {
    get("error").textContent = error.message;
    get("error").hidden = false;
    get("address").focus();
  } finally {
    get("start").disabled = false;
  }
};

get("confirm").onclose = () => get("payout").reset();
get("demo").onclick = () => begin(null);
get("action").onclick = () => {
  if (active) return active.stop("You stopped the run.");
  if (blockUrl) URL.revokeObjectURL(blockUrl);
  get("session").hidden = true;
  get("setup").hidden = false;
  get("configure").focus({ preventScroll: true });
};
get("help").onclick = () => {
  active?.stop("Stopped when you opened the guide.");
  get("info").showModal();
};
for (const close of document.querySelectorAll(".close")) {
  close.onclick = () => close.closest("dialog").close();
}

function stopHidden() {
  active?.stop("Stopped when you left the page.");
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopHidden();
});
document.addEventListener("freeze", stopHidden);
window.addEventListener("pagehide", stopHidden);
window.addEventListener("offline", () => {
  if (active && !active.demo) active.stop("Stopped because the connection went offline.");
});

if (window.top === window && window.isSecureContext && window.Worker && window.WebAssembly &&
    navigator.locks && AbortSignal.any && AbortSignal.timeout) {
  get("configure").disabled = false;
  get("demo").disabled = false;
} else {
  get("unsupported").hidden = false;
  get("unsupported").textContent = "Open this site directly in a recent browser over HTTPS or localhost.";
}
