import { payoutScript } from "./address.js";
import { rpc } from "./bitcoin.js";
import { Session } from "./session.js";

const get = id => document.getElementById(id);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const selectedSeconds = () => get("duration").valueAsNumber;
const threads = () => get("threads").valueAsNumber;

// Dialog autofocus can match :focus-visible even after a tap on iOS.
const root = document.documentElement;
document.addEventListener("pointerdown", () => root.classList.add("pointer"), true);
document.addEventListener("keydown", event => {
  if (event.key === "Tab" || event.key.startsWith("Arrow")) root.classList.remove("pointer");
}, true);

function durationLabel(seconds) {
  const minutes = Math.floor(seconds / 60);
  const parts = [];
  if (minutes) parts.push(minutes + (minutes === 1 ? " minute" : " minutes"));
  if (seconds % 60) parts.push(seconds % 60 + " seconds");
  return parts.join(" ");
}

function syncSliders() {
  for (const input of [get("duration"), get("threads")]) {
    const progress = (input.valueAsNumber - input.min) / (input.max - input.min);
    input.style.setProperty("--fill", progress * 100 + "%");
  }
  get("duration-value").value = displayTime(selectedSeconds() * 1000);
  get("duration").setAttribute("aria-valuetext", durationLabel(selectedSeconds()));
  get("threads-value").value = threads();
  get("cpu-hint").textContent = threads() > 4 ? "High load. Your device may slow down or heat up quickly." :
    "Each thread uses the selected warmth level.";
}
get("duration").oninput = get("threads").oninput = syncSliders;
window.addEventListener("pageshow", syncSliders);
syncSliders();

const clickSound = new Audio("assets/click.wav");
let priorSession;
function restoreAudio() {
  if (priorSession === undefined) return;
  try { navigator.audioSession.type = priorSession; } catch {}
  priorSession = undefined;
}
clickSound.addEventListener("ended", restoreAudio);
clickSound.addEventListener("error", restoreAudio);
window.addEventListener("pagehide", restoreAudio);

function playClick() {
  if (!get("sounds").checked) return;
  // Request media playback for the user-initiated click only.
  try {
    if (navigator.audioSession) {
      priorSession ??= navigator.audioSession.type;
      navigator.audioSession.type = "playback";
    }
  } catch { restoreAudio(); }
  try {
    clickSound.currentTime = 0;
    clickSound.play().catch(restoreAudio);
  } catch {
    restoreAudio();
  }
}

// On touch WebKit a direct tap on a native switch can produce a system
// tick. Preserve the radio group's single choice and keyboard navigation.
const heatInputs = [...document.querySelectorAll("[name=heat]")];
const useSwitch = navigator.maxTouchPoints > 0 && "switch" in heatInputs[0];
function selectHeat(selected) {
  for (const input of heatInputs) {
    input.checked = input === selected;
    input.tabIndex = input.checked ? 0 : -1;
    input.setAttribute("aria-checked", String(input.checked));
  }
}
if (useSwitch) {
  const initial = heatInputs.find(input => input.checked);
  heatInputs[0].closest("fieldset").setAttribute("role", "radiogroup");
  for (const [i, input] of heatInputs.entries()) {
    input.type = "checkbox";
    input.switch = true;
    input.setAttribute("role", "radio");
    input.addEventListener("keydown", event => {
      const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
      if (!delta) return;
      event.preventDefault();
      const next = heatInputs[(i + delta + heatInputs.length) % heatInputs.length];
      next.focus();
      next.click();
    });
  }
  selectHeat(initial);
}

for (const input of heatInputs) {
  const icon = input.parentElement.querySelector("img");
  let hop;
  function celebrate() {
    if (reducedMotion.matches || !icon.animate) return;
    hop?.cancel();
    hop = icon.animate([
      { transform: "none" },
      { transform: "scale(1.13, .84)", offset: .16 },
      { transform: "translateY(-6px) rotate(12deg) scale(.96, 1.12)", offset: .43 },
      { transform: "scale(1.09, .9) rotate(-5deg)", offset: .72 },
      { transform: "none" },
    ], { duration: 440, easing: "ease-in-out" });
  }
  let lastClick = -Infinity;
  input.addEventListener("click", () => {
    if (useSwitch) selectHeat(input);
    else navigator.vibrate?.(10);
    lastClick = performance.now();
    celebrate();
    playClick();
  });
  input.addEventListener("change", () => {
    if (performance.now() - lastClick < 40) return;
    celebrate();
    playClick();
  });
}

for (const [id, supported] of [["gpu", navigator.gpu], ["awake", navigator.wakeLock]]) {
  if (!supported) {
    get(id).checked = false;
    get(id).disabled = true;
    get(id + "-hint").textContent = "Unavailable in this browser.";
  }
}
get("settings").onclick = () => get("options").showModal();
get("done").onclick = () => get("options").close();
const formatter = new Intl.NumberFormat("en-US");
const formatOdds = new Intl.NumberFormat("en-US", {
  notation: "compact", compactDisplay: "long", maximumSignificantDigits: 3,
});
let active;
let blockUrl;

// 96 frames at 30 fps. Reuse the 24-frame stride except for three blink
// frames and 29 frames of the coin toss. The sheet has 7 columns and 8 rows.
const mascot = get("mascot");
const poses = get("poses");
const walkFrames = Array.from({ length: 97 }, (_, i) => {
  let cell = i % 24;
  if (i >= 14 && i <= 16) cell = 24 + i - 14;
  if (i >= 28 && i <= 56) cell = 27 + i - 28;
  const x = -(cell % 7) * 100 / 7;
  const y = -Math.floor(cell / 7) * 100 / 8;
  return { transform: `translate(${x}%, ${y}%)`, easing: "steps(1, end)" };
});
let walk;
let walkRequest = 0;

function stopWalk() {
  walkRequest++;
  walk?.cancel();
  walk = null;
  poses.parentElement.hidden = true;
}

async function startWalk(loop) {
  if (document.hidden || reducedMotion.matches || !poses.animate) return;
  const request = ++walkRequest;
  if (!poses.src) poses.src = "assets/walk.webp";
  try {
    await poses.decode();
  } catch {
    return; // Keep the original illustration if the animation cannot load.
  }
  if (request !== walkRequest || document.hidden || reducedMotion.matches) return;
  walk?.cancel();
  poses.parentElement.hidden = false;
  walk = poses.animate(walkFrames, { duration: 3200, iterations: loop ? Infinity : 1 });
  walk.onfinish = () => {
    if (request === walkRequest) stopWalk();
  };
}

function previewWalk() {
  if (!active && !walk) startWalk(false);
}
mascot.addEventListener("pointerenter", event => {
  if (event.pointerType === "mouse") previewWalk();
});
mascot.addEventListener("click", previewWalk);
mascot.disabled = reducedMotion.matches;
reducedMotion.addEventListener("change", () => {
  mascot.disabled = reducedMotion.matches || Boolean(active);
  if (reducedMotion.matches) stopWalk();
  else if (active) startWalk(true);
});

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
  if (run.job && !run.demo) {
    get("status").textContent = "Solo mining block #" + formatter.format(run.job.height);
    get("note").textContent = run.threads + (run.threads === 1 ? " CPU thread" : " CPU threads") +
      (run.gpu ? " + GPU" : "") + (run.awake ? " · " + run.screen : "") + ". Stop if hot.";
  }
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
  stopWalk();
  mascot.disabled = reducedMotion.matches;
  get("settings").disabled = false;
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
  get("setup").inert = true;
  get("settings").disabled = true;
  get("session").hidden = false;
  get("solution").hidden = true;
  get("headline").textContent = script ? "Now cooking" : "Demo run";
  get("status").textContent = script ? "Getting the latest Bitcoin block…" : "Replaying Bitcoin’s first block";
  get("counter-label").textContent = "Time left";
  get("note").textContent = script ? "Stop if your device feels hot." : "10,000 hashes · No payout";
  get("action").textContent = script ? "Stop mining" : "Stop demo";
  get("action").focus({ preventScroll: true });
  mascot.disabled = true;
  startWalk(true);
  active = new Session({
    script,
    seconds: selectedSeconds(),
    threads: threads(),
    gpu: get("gpu").checked,
    awake: get("awake").checked,
    budget: Number(document.querySelector("[name=heat]:checked").value),
    update: draw,
    finish,
  });
  draw(active);
  const bounds = get("action").getBoundingClientRect();
  if (bounds.bottom > innerHeight || bounds.top < 0) get("action").scrollIntoView({ block: "nearest" });
  active.start();
}

get("configure").onclick = () => {
  const percent = Number(document.querySelector("[name=heat]:checked").value) * 2;
  get("terms").textContent = "Mine Bitcoin for up to " + durationLabel(selectedSeconds()) +
    (threads() === 1 ? " at about " + percent + "% of one CPU core" :
      " on " + threads() + " CPU threads at about " + percent + "% load each") +
    (get("gpu").checked ? ", plus GPU work" : "") + ". " +
    (get("awake").checked ? "We’ll ask the screen to stay awake. " : "") + "The chance of a payout is vanishingly small.";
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
  get("setup").inert = false;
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
  stopWalk();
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
