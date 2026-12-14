import { payoutScript } from "./address.js";
import { rpc } from "./bitcoin.js";
import { Session, crispyBudget } from "./session.js?v=541e508f9f";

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

const mute = get("mute");
try { mute.checked = localStorage.getItem("hashbrown-muted") === "true"; } catch {}
const musicLevel = 0.16;
const clickSound = "assets/click.wav?v=2";
const coinSound = "assets/coin-flip.wav?v=2";
const effects = new Map();
const playing = new Map();
let context, music, musicGain, priorSession, audioCheck, suspendTimer;
let sizzleBuffer, sizzle;
let audioPaused = true;
let needsGesture = false;

// Reverse an unfinished fade from its current level on a quick second tap.
function fadeMusic(level, seconds) {
  if (!musicGain) return;
  const now = context.currentTime;
  const current = musicGain.value;
  musicGain.cancelScheduledValues(now);
  musicGain.setValueAtTime(seconds ? current : level, now);
  if (seconds) musicGain.linearRampToValueAtTime(level, now + seconds);
}

async function loadMusic(player) {
  const response = await fetch("assets/strut.flac");
  if (!response.ok) throw new Error("Music unavailable");
  const buffer = await player.decodeAudioData(await response.arrayBuffer());
  if (player !== context) return;
  const source = player.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const volume = player.createGain();
  musicGain = volume.gain;
  musicGain.value = 0;
  source.connect(volume).connect(player.destination);
  source.start();
  if (!audioPaused) fadeMusic(musicLevel, 0.14);
  return source;
}

function stopSizzle() {
  if (!sizzle) return;
  const { source, gain } = sizzle;
  sizzle = null;
  const now = source.context.currentTime;
  gain.cancelScheduledValues(now);
  gain.setTargetAtTime(0, now, 0.012);
  source.stop(now + 0.07);
}

async function startSizzle(run) {
  if (!context || audioPaused || mute.checked || !run?.started || sizzle) return;
  const player = context;
  try {
    sizzleBuffer ??= fetch("assets/sizzle.flac")
      .then(response => response.arrayBuffer())
      .then(data => player.decodeAudioData(data));
    const buffer = await sizzleBuffer;
    if (active !== run || audioPaused || mute.checked || player !== context || sizzle) return;
    const source = player.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const volume = player.createGain();
    const gain = volume.gain;
    gain.value = 0;
    gain.setTargetAtTime(0.17, player.currentTime, 0.07);
    source.connect(volume).connect(player.destination);
    source.start();
    sizzle = { source, gain };
  } catch {
    sizzleBuffer = null;
  }
}

function startAudio() {
  if (mute.checked || document.hidden) return;
  if (!audioPaused && context?.state === "running" && music) return;
  clearTimeout(suspendTimer);
  try {
    if (navigator.audioSession && priorSession === undefined) {
      priorSession = navigator.audioSession.type;
      navigator.audioSession.type = "playback";
    }
  } catch {}
  if (!window.AudioContext) return;
  try {
    if (!context || context.state === "closed") {
      stopSizzle();
      context = new AudioContext();
      for (const url of [clickSound, coinSound, ...cheers]) loadEffect(url);
      music = musicGain = null;
    }
    const player = context;
    if (audioPaused || player.state !== "running") player.resume().catch(() => {});
    if (audioPaused) fadeMusic(musicLevel, 0.14);
    audioPaused = false;
    startSizzle(active);
    music ??= loadMusic(player).catch(() => {
      if (player === context) music = null;
    });
  } catch {
    // A browser can require another gesture to allow playback.
  }
}

async function suspendAudio() {
  const player = context;
  if (!audioPaused) return;
  try { await player?.suspend(); } catch {}
  if (!audioPaused || player !== context) return;
  if (priorSession !== undefined) {
    try { navigator.audioSession.type = priorSession; } catch {}
    priorSession = undefined;
  }
}

function quietAudio() {
  clearTimeout(audioCheck);
  for (const effect of playing.values()) effect.source?.stop();
  playing.clear();
  stopSizzle();
  if (audioPaused) return;
  audioPaused = true;
  // Schedule silence on the audio clock even if iOS freezes page timers.
  // Only the later suspension and session release need a JS timer.
  if (musicGain && context.state === "running") {
    const leaving = !mute.checked;
    fadeMusic(0, leaving ? 0.018 : 0.045);
    suspendTimer = setTimeout(suspendAudio, leaving ? 80 : 120);
  } else {
    fadeMusic(0, 0);
    suspendAudio();
  }
}

// Decode once so quick taps never have to seek or restart media elements.
function loadEffect(url) {
  if (!effects.has(url)) {
    const player = context;
    const decoded = fetch(url)
      .then(response => response.arrayBuffer())
      .then(data => player.decodeAudioData(data))
      .catch(() => { effects.delete(url); });
    effects.set(url, decoded);
  }
  return effects.get(url);
}

async function playFeedback(url = clickSound, channel = url) {
  if (mute.checked || document.hidden || !context) return;
  const player = context;
  playing.get(channel)?.source?.stop();
  const effect = {};
  playing.set(channel, effect);
  const buffer = await loadEffect(url);
  if (!buffer || player !== context || playing.get(channel) !== effect) return;
  const source = player.createBufferSource();
  effect.source = source;
  source.buffer = buffer;
  source.connect(player.destination);
  source.onended = () => {
    if (playing.get(channel) === effect) playing.delete(channel);
  };
  source.start();
}

// Unlock audio in a user gesture. Suspending preserves the exact loop position.
document.addEventListener("keydown", unlockAudio, true);
document.addEventListener("click", unlockAudio, true);
document.addEventListener("pointerup", unlockAudio, true);
document.addEventListener("input", startAudio, true);
mute.onchange = () => {
  try { localStorage.setItem("hashbrown-muted", String(mute.checked)); } catch {}
  if (mute.checked) quietAudio();
  else startAudio();
};

// WebKit can report "running" with a stopped audio clock. Check for
// progress, then try one suspend/resume cycle without blocking the UI.
function resumeAudio(retried = false) {
  if (mute.checked || document.hidden) return;
  clearTimeout(audioCheck);
  startAudio();
  // A first visit can leave the decoded loop waiting for user activation.
  // Keep it ready instead of rebuilding the context on the first tap.
  if (!context || (context.state === "suspended" && context.currentTime === 0)) return;
  const player = context;
  const before = player.currentTime;
  audioCheck = setTimeout(() => {
    if (player !== context || document.hidden || mute.checked) return;
    if (player.state === "running" && player.currentTime > before) {
      needsGesture = false;
      return;
    }
    if (retried) {
      needsGesture = true;
      return;
    }
    if (player.state === "running") player.suspend().catch(() => {});
    audioCheck = setTimeout(() => resumeAudio(true), 80);
  }, 450);
}

function unlockAudio() {
  if (mute.checked || document.hidden) return;
  if (needsGesture && context?.state === "running") {
    needsGesture = false;
    stopSizzle();
    context?.close().catch(() => {});
    context = music = musicGain = null;
  }
  startAudio();
}

// On touch WebKit a direct tap on a native switch can produce a system
// tick. Preserve the radio group's single choice and keyboard navigation.
const heatInputs = [...document.querySelectorAll("[name=heat]")];
const selectedBudget = () => Number(heatInputs.find(input => input.checked).value);
const useSwitch = navigator.maxTouchPoints > 0 && !navigator.vibrate && "switch" in heatInputs[0];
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

const cheers = [];
for (const input of heatInputs) {
  const icon = input.parentElement.querySelector("img");
  const cheer = icon.src.replace(".svg", ".wav?v=2");
  cheers.push(cheer);
  let hop;
  function celebrate() {
    playFeedback(cheer, "voice");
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
    lastClick = performance.now();
    celebrate();
    playFeedback();
  });
  input.addEventListener("change", () => {
    if (performance.now() - lastClick < 40) return;
    celebrate();
    playFeedback();
  });
}

for (const [id, supported] of [["gpu", navigator.gpu], ["awake", navigator.wakeLock]]) {
  if (!supported) {
    get(id).checked = false;
    get(id).disabled = true;
    get(id + "-hint").textContent = "Unavailable in this browser.";
  }
}
get("settings").onclick = () => {
  get("work-settings").hidden = Boolean(active);
  get("options").showModal();
};
get("done").onclick = () => get("options").close();
const formatter = new Intl.NumberFormat("en-US");
const formatOdds = new Intl.NumberFormat("en-US", {
  notation: "compact", compactDisplay: "long", maximumSignificantDigits: 3,
});
let active;
let blockUrl;

// Walk continuously at 30 fps. The arm carries the coin until a separate
// clock triggers a single toss, so a tap never competes with a baked-in flip.
const mascot = get("mascot");
const firstPose = get("first-pose");
const poses = get("poses");
const flip = get("flip");
const frameMs = 1000 / 30;
const cycleMs = 3200;
function animateSheet(sheet, columns, rows, cellAt, count = 96, iterations = Infinity) {
  const frames = Array.from({ length: count + 1 }, (_, i) => {
    const cell = cellAt(i);
    const x = -(cell % columns) * 100 / columns;
    const y = -Math.floor(cell / columns) * 100 / rows;
    return { transform: `translate(${x}%, ${y}%)`, easing: "steps(1, end)" };
  });
  return sheet.animate(frames, { duration: count * frameMs, iterations });
}

let walk, carry, toss, nextFlip;
let flipOnLoad = false;
function pauseWalk() {
  clearTimeout(nextFlip);
  flipOnLoad = false;
  walk?.pause();
  carry?.pause();
  toss?.cancel();
  toss = null;
}

function syncWalk() {
  mascot.disabled = reducedMotion.matches || !poses.animate;
  if (document.hidden || mascot.disabled) {
    pauseWalk();
    if (mascot.disabled) {
      poses.parentElement.hidden = flip.parentElement.hidden = true;
      firstPose.hidden = false;
      if (walk) walk.currentTime = carry.currentTime = 0;
    }
    return;
  }
  if (!poses.src) poses.src = "assets/stride.webp?v=2";
  if (!flip.src) flip.src = "assets/flip.webp?v=2";
  if (!poses.naturalWidth || !flip.naturalWidth) return;
  firstPose.hidden = true;
  poses.parentElement.hidden = flip.parentElement.hidden = false;
  if (!walk) {
    walk = animateSheet(poses, 7, 6, i => {
      if (i >= 14 && i <= 16) return 24 + i - 14; // blink
      if (i >= 31 && i <= 40) return 27 + i - 31; // wink
      return i % 24;
    });
    carry = animateSheet(flip, 8, 9, i => i % 24, 24);
    if (flipOnLoad) flipCoin(true);
    else nextFlip = setTimeout(flipCoin, 23 * frameMs);
  } else if (walk.playState === "paused") {
    walk.play();
    carry.play();
    nextFlip = setTimeout(flipCoin, cycleMs);
  }
}

function flipCoin(manual = false) {
  if (reducedMotion.matches || document.hidden) return;
  flipOnLoad = manual && !carry;
  if (!carry) return;
  clearTimeout(nextFlip);
  nextFlip = setTimeout(flipCoin, cycleMs);
  // A tap in flight resets the clock without interrupting the catch.
  if (toss && toss.currentTime < 31 * frameMs) return;
  toss?.cancel();
  // Frames 23–61 occupy cells 33–71. Match the underlying arm at handoff.
  carry.currentTime = 23 * frameMs;
  toss = animateSheet(flip, 8, 9, i => 33 + i, 38, 1);
  toss.onfinish = () => { toss = null; };
  if (manual) playFeedback(coinSound);
}
function onMascotPress(event) {
  if (event.isPrimary && event.button === 0) flipCoin(true);
}
mascot.addEventListener("pointerdown", onMascotPress);
mascot.addEventListener("click", event => {
  if (event.detail === 0) flipCoin(true); // keyboard or assistive activation
});
poses.addEventListener("load", syncWalk);
flip.addEventListener("load", syncWalk);
reducedMotion.addEventListener("change", syncWalk);
syncWalk();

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
  if (run === active && run.started && !run.count) startSizzle(run);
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
  stopSizzle();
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
  get("session").hidden = false;
  get("solution").hidden = true;
  get("headline").textContent = script ? "Mega cooking" : "Demo run";
  get("status").textContent = script ? "Getting the latest Bitcoin block…" : "Replaying Bitcoin’s first block";
  get("counter-label").textContent = "Time left";
  get("note").textContent = script ? "Stop if your device feels hot." : "10,000 hashes · No payout";
  get("action").textContent = script ? "Stop mining" : "Stop demo";
  get("action").focus({ preventScroll: true });
  active = new Session({
    script,
    seconds: selectedSeconds(),
    threads: threads(),
    gpu: get("gpu").checked,
    awake: get("awake").checked,
    budget: selectedBudget(),
    update: draw,
    finish,
  });
  draw(active);
  const bounds = get("action").getBoundingClientRect();
  if (bounds.bottom > innerHeight || bounds.top < 0) get("action").scrollIntoView({ block: "nearest" });
  active.start();
}

get("configure").onclick = () => {
  get("error").hidden = true;
  get("confirm").querySelector(".caution").textContent = selectedBudget() === crispyBudget
    ? "Crispy runs at full speed and drains battery fast. Stop if hot."
    : "Mining drains your battery. Stop if your device feels hot.";
  get("confirm").showModal();
};

get("payout").onsubmit = async event => {
  event.preventDefault();
  const address = get("address").value.trim();
  get("start").disabled = shortcut.disabled = true;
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
    get("start").disabled = shortcut.disabled = false;
  }
};

const addressInput = get("address");
const shortcut = get("genesis");
const genesisAddress = shortcut.dataset.address;
const shortcutLabel = shortcut.textContent;
const recipientHint = get("recipient").textContent;
let ownAddress = "";

function syncRecipient() {
  const genesis = addressInput.value.trim() === genesisAddress;
  shortcut.textContent = genesis ? "Use my own address" : shortcutLabel;
  get("recipient").textContent = genesis
    ? "Payout to Satoshi’s address."
    : recipientHint;
  get("start").textContent = genesis ? "Mine for Satoshi" : "Start mining";
  get("error").hidden = true;
}

shortcut.onclick = () => {
  if (addressInput.value.trim() === genesisAddress) {
    addressInput.value = ownAddress;
    addressInput.readOnly = false;
    ownAddress = "";
  } else {
    ownAddress = addressInput.value;
    addressInput.value = genesisAddress;
    addressInput.readOnly = true;
  }
  syncRecipient();
};
addressInput.oninput = syncRecipient;
get("confirm").onclose = () => {
  if (suspendedDialog === get("confirm") || get("confirm").open) return;
  get("payout").reset();
  ownAddress = "";
  addressInput.readOnly = false;
  syncRecipient();
};

get("demo").onclick = () => begin(null);
get("action").onclick = () => {
  if (active) return active.stop("You stopped the run.");
  if (blockUrl) URL.revokeObjectURL(blockUrl);
  get("session").hidden = true;
  get("setup").inert = false;
  get("configure").focus({ preventScroll: true });
};
get("help").onclick = () => get("info").showModal();
for (const close of document.querySelectorAll(".close")) {
  close.onclick = () => close.closest("dialog").close();
}
for (const dialog of [get("options"), get("info")]) {
  // Backdrop taps target the dialog itself, as do taps on its padding.
  const outside = event => {
    const rect = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom);
  };
  let startedOutside = false;
  dialog.addEventListener("pointerdown", event => {
    startedOutside = event.isPrimary && event.button === 0 && outside(event);
  });
  dialog.addEventListener("click", event => {
    if (startedOutside && outside(event)) dialog.close();
    startedOutside = false;
  });
}

let suspendedDialog, dialogScroll;
let pagePaused = false;
function stopHidden() {
  if (pagePaused) return;
  pagePaused = true;
  quietAudio();
  pressed = null;
  pauseWalk();
  active?.stop("Stopped when you left the page.");
  // Release the modal backdrop and inert background before page suspension.
  const dialog = document.querySelector("dialog[open]");
  if (dialog) {
    suspendedDialog = dialog;
    dialogScroll = dialog.scrollTop;
    dialog.close();
  }
}
function restorePage() {
  if (document.hidden) return;
  pagePaused = false;
  if (suspendedDialog) {
    const dialog = suspendedDialog;
    suspendedDialog = null;
    if (dialog === get("options")) get("work-settings").hidden = Boolean(active);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = dialogScroll;
  }
  syncWalk();
  resumeAudio();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopHidden();
  else restorePage();
});
document.addEventListener("freeze", stopHidden);
document.addEventListener("resume", restorePage);
window.addEventListener("pagehide", stopHidden);
window.addEventListener("pageshow", restorePage);
startAudio();
// On phones, a swipe away can blur the window before visibility changes.
// Fade early without stopping work unless the page actually becomes hidden.
if (navigator.maxTouchPoints) window.addEventListener("blur", quietAudio);
window.addEventListener("focus", restorePage);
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

// Prefer a short device vibration where available. Some browsers only
// allow the first one after pointerup, so retry on click if needed.
function vibrate(ms) {
  try { return navigator.vibrate?.(ms) === true; }
  catch { return false; }
}

const tapSelector = "button:enabled, a[href], input[type=checkbox]:enabled, input[type=radio]:enabled";
let pressed;
document.addEventListener("pointerdown", event => {
  if (!event.isPrimary || event.button !== 0) return;
  const control = event.target.closest(tapSelector);
  pressed = control && vibrate(10) ? control : null;
}, true);
document.addEventListener("pointercancel", () => { pressed = null; }, true);
document.addEventListener("click", event => {
  const control = event.target.closest(tapSelector);
  if (control && (event.detail === 0 || control !== pressed)) vibrate(10);
  pressed = null;
  // The mascot and warmth choices handle their own sound effects.
  if (control !== mascot && control?.matches("button, a, .toggle input")) playFeedback();
}, true);

const duration = get("duration");
let lastStep = duration.value;
duration.addEventListener("input", () => {
  if (duration.value !== lastStep) vibrate(6);
  lastStep = duration.value;
});
window.addEventListener("pageshow", () => { lastStep = duration.value; });

// On iPhone the native switch itself needs the touch. Keep the real
// button for keyboard use, accessible names, form validation and focus.
function installSwitchTargets() {
  for (const control of document.querySelectorAll("button, #solution a")) {
    const shell = document.createElement("span");
    shell.className = "tap-target";
    const tick = document.createElement("input");
    tick.type = "checkbox";
    tick.switch = true;
    tick.tabIndex = -1;
    tick.setAttribute("aria-hidden", "true");
    tick.setAttribute("autocomplete", "off");
    control.before(shell);
    shell.append(control, tick);
    tick.onclick = () => {
      if (control === mascot) return; // The toss starts on pointerdown.
      control.click();
    };
    if (control === mascot) tick.onpointerdown = onMascotPress;
  }
  for (const input of document.querySelectorAll(".toggle input")) {
    input.switch = true;
    const knob = document.createElement("span");
    knob.className = "knob";
    knob.setAttribute("aria-hidden", "true");
    input.after(knob);
  }
}

if (useSwitch) installSwitchTargets();
