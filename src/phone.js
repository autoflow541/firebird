// Firebird Light: the phone page. Runs on a phone's browser, not in Electron.
//
// The whole screen is a light. It shows the show's scene colour, dimmed by the show's
// master, black on a blackout, and pulses on the beat. The beat comes from one of:
//   THE SHOW  the show's own beat events (the same clock the console and lights use),
//             smoothed by a phase-locked follower so Wi-Fi jitter does not show.
//   MY MIC    the phone listens. realtime-bpm-analyzer hears the tempo and each kick;
//             a small tracker locks a beat grid to those kicks (src/beatphase.js).
//
// Safety, in this order: a show blackout is black on every phone; the pulse never
// flashes more than 3 times a second (src/lightmath.js flashEvery, WCAG 2.3.1);
// STEADY turns the pulse off and is the default if the phone asks for reduced motion;
// the camera is never used and the mic only starts when you tap MY MIC.

const LM = window.FirebirdLightMath;
const BP = window.FirebirdBeatPhase;

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const TOKEN = params.get("t") || "";
const TLS_PORT = Number(($('meta[name="firebird-tls-port"]') || {}).content) || 0;

// Measured / assumed latencies, in ms. Not calibrated per device: they only nudge the
// flash so it lands on the beat instead of just after it.
const DISPLAY_LEAD_MS = 25;   // a frame we draw now reaches the eye a frame or two later
const LOCK_CONFIDENCE = 0.45; // how tightly kicks must agree before we trust the grid
const STALE_MS = 3000;        // no kick for this long: the music stopped, drop the grid
const MIN_FLASH_GAP_MS = 334; // unlocked kick-flashes: never faster than 3 per second
const NO_SHOW_MS = 8000;      // how long to look for the show before saying it is unreachable

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: just don't remember */ } }
};

// ---- state ---------------------------------------------------------------
let mode = "follow";                                       // "follow" | "listen"
let pulseMode = store.get("firebird.light.pulse") || (reducedMotion ? "steady" : "soft");
if (!LM.DEPTH.hasOwnProperty(pulseMode)) pulseMode = "soft";

let show = { scene: "INTRO", blackout: false, master: 100, bpm: 120, pulse: 1, connected: false };
let seenFirst = false;
let es = null;
let esOpenedAt = 0;
let raf = 0;
let running = false;
let wakeLock = null;
let barOpen = true;

const follower = LM.makeBeatFollower();
const tracker = BP.makePhaseTracker();
let listen = null; // { ctx, stream, rba, bpm, locked, counter, prevPhase, lastKickAt, lastFlashAt, flashAt, status }

// ---- small UI helpers ----------------------------------------------------
const light = $("#light"), gate = $("#gate"), bar = $("#bar"), menuBtn = $("#menuBtn");
const statusEl = $("#status"), hintEl = $("#hint"), gateNote = $("#gateNote");

function setStatus(text) { if (statusEl.textContent !== text) statusEl.textContent = text; }

function secureLink() {
  if (!TLS_PORT || !TOKEN) return null;
  const u = new URL(location.href);
  u.protocol = "https:"; u.port = String(TLS_PORT); u.pathname = "/light"; u.search = "?t=" + encodeURIComponent(TOKEN);
  return u.toString();
}

// Show a note, optionally ending with a link to the secure (HTTPS) version of this page.
function setNote(el, text, withLink) {
  el.textContent = text + " ";
  const href = withLink && secureLink();
  if (href) { const a = document.createElement("a"); a.href = href; a.textContent = "Open the secure link"; el.appendChild(a); }
}

function setPressed(selector, attr, value) {
  document.querySelectorAll(selector).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset[attr] === value)));
}

// A message about something that just went wrong (mic blocked, engine failed). Kept as
// state so a re-render of the controls never wipes it before the user has read it.
let notice = { text: "", link: false };
function setNotice(text, link) { notice = { text: text || "", link: !!link }; renderControls(); }

function renderControls() {
  setPressed("[data-mode]", "mode", mode);
  setPressed("[data-pulse]", "pulse", pulseMode);
  const listenBtn = $('[data-mode="listen"]');
  const canListen = window.isSecureContext && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  listenBtn.setAttribute("aria-disabled", String(!canListen));
  if (notice.text) setNote(hintEl, notice.text, notice.link);
  else if (pulseMode === "full") hintEl.textContent = "FULL flashes the whole screen up to 3 times a second.";
  else if (!canListen) setNote(hintEl, "MY MIC needs the secure link, and the screen may sleep without it.", true);
  else hintEl.textContent = "";
}

// ---- the show (server-sent events) ----------------------------------------
function connectShow() {
  if (es) es.close();
  seenFirst = false;
  esOpenedAt = performance.now();
  es = new EventSource("/events?t=" + encodeURIComponent(TOKEN));
  es.onopen = () => { show.connected = true; };
  es.onerror = () => { show.connected = false; };
  es.onmessage = (e) => {
    let s; try { s = JSON.parse(e.data); } catch { return; }
    const now = performance.now();
    const beatChanged = seenFirst && s.pulse !== show.pulse;
    show = { scene: s.scene, blackout: !!s.blackout, master: s.master, bpm: s.bpm, pulse: s.pulse, connected: true };
    follower.setPeriod(60000 / (s.bpm || 120));
    // The first message is just "where things are now", not a beat. After that, a change
    // of beat-in-bar IS a beat arriving.
    if (beatChanged) follower.beat(now, 60000 / (s.bpm || 120), (s.pulse || 1) - 1);
    seenFirst = true;
  };
}

// ---- listening (the phone's mic) -------------------------------------------
async function startListening() {
  if (listen) return true;
  notice = { text: "", link: false };
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setNotice("MY MIC needs the secure link.", true);
    return false;
  }
  let stream;
  try {
    // Turn the phone's voice processing OFF: it would flatten the music we want to hear.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    setNotice("The mic is blocked. Allow it in your browser settings, then tap MY MIC again.");
    return false;
  }
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try { await ctx.resume(); } catch { /* resumes on the next gesture */ }
  const src = ctx.createMediaStreamSource(stream);
  let rba = null;
  try {
    const { createRealtimeBpmAnalyzer } = await import("/vendor/rba/index.esm.js");
    rba = await createRealtimeBpmAnalyzer(ctx, { processorUrl: "/vendor/rba/realtime-bpm-processor.js", liveInput: stream.getAudioTracks()[0] });
    src.connect(rba.input); // analysis only: nothing is routed to the speaker, so no feedback
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    setNotice("Couldn't start the listening engine on this phone.");
    return false;
  }
  tracker.reset();
  const L = { ctx, stream, rba, bpm: 0, locked: false, counter: 0, prevPhase: 0, lastKickAt: -Infinity, lastFlashAt: -Infinity, flashAt: -Infinity, heard: false };
  rba.on("reading", (r) => {
    L.bpm = r.bpm;
    if (r.bpmExact > 0) tracker.setPeriod(60000 / r.bpmExact);
  });
  // A kick, stamped on the AUDIO clock when its attack reached the mic. Convert to the
  // page clock by subtracting how long ago that was.
  rba.on("kick", ({ contextTime, strength }) => {
    const now = performance.now();
    const t = now - (ctx.currentTime - contextTime) * 1000;
    tracker.onset(t, strength);
    L.heard = true;
    L.lastKickAt = t;
    if (now - L.lastFlashAt >= MIN_FLASH_GAP_MS) { L.lastFlashAt = now; L.flashAt = now; }
  });
  listen = L;
  return true;
}

function stopListening() {
  if (!listen) return;
  try { listen.rba && listen.rba.stop(); } catch { /* already stopped */ }
  listen.stream.getTracks().forEach((t) => t.stop());
  try { listen.ctx.close(); } catch { /* already closed */ }
  listen = null;
  tracker.reset();
}

// ---- the frame loop ---------------------------------------------------------
function listenGain(now, depth) {
  const L = listen;
  const ahead = now + DISPLAY_LEAD_MS;
  const r = tracker.read(ahead);
  const fresh = ahead - tracker.lastOnset < STALE_MS;
  if (r && fresh && r.confidence >= LOCK_CONFIDENCE) {
    L.locked = true;
    if (r.phase01 < L.prevPhase - 0.5) L.counter++; // phase wrapped: a new beat started
    L.prevPhase = r.phase01;
    const every = LM.flashEvery(60000 / r.period);
    return LM.pulseGain(depth, (L.counter % every) + r.phase01);
  }
  // Not locked on a grid: pulse on each kick as it is heard (still capped at 3 a second).
  L.locked = false;
  const beatsSince = (now - L.flashAt) / 500; // fall over about one beat
  return now - L.flashAt < 1500 ? LM.pulseGain(depth, beatsSince) : 1;
}

function frame() {
  if (!running) return;
  const now = performance.now();
  const depth = LM.DEPTH[pulseMode]; // STEADY is 0; reduced-motion phones start on STEADY
  let gain = 1;
  if (mode === "listen" && listen) gain = listenGain(now, depth);
  else if (mode === "follow") gain = LM.followerGain(follower, now + DISPLAY_LEAD_MS, depth, show.bpm);

  const rgb = LM.frameRGB({
    color: LM.sceneColor(show.scene),
    master: show.connected ? show.master : 100,
    gain,
    blackout: show.connected && show.blackout // the show's blackout is dark on every screen
  });
  light.style.background = "rgb(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + ")";
  updateStatus(now);
  raf = requestAnimationFrame(frame);
}

let lastStatusAt = 0;
function updateStatus(now) {
  if (now - lastStatusAt < 400) return; // announce calmly: this is a live region
  lastStatusAt = now;
  if (!TOKEN) return setStatus("This link has no access code. Open it from the Firebird window.");
  if (mode === "listen" && listen) {
    if (!listen.heard) return setStatus("Listening. Play some music near the phone.");
    if (listen.locked && listen.bpm) return setStatus("Listening. " + listen.bpm + " BPM.");
    return setStatus(listen.bpm ? "Listening. No steady beat right now." : "Listening. Finding the beat.");
  }
  if (show.connected) return setStatus("Following the show. " + show.scene + ", " + show.bpm + " BPM" + (show.blackout ? ", blackout." : "."));
  setStatus(now - esOpenedAt > NO_SHOW_MS ? "Can't reach the show. Check you are on the same Wi-Fi and the link is current." : "Looking for the show.");
}

// ---- screen: fullscreen + keep awake ----------------------------------------
async function keepAwake() {
  try {
    if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
  } catch { /* denied or unsupported: the hint tells the user */ }
}
document.addEventListener("visibilitychange", () => { if (running && document.visibilityState === "visible" && !wakeLock) keepAwake(); });

// ---- wiring -------------------------------------------------------------------
function showBar(open) {
  barOpen = open;
  bar.hidden = !open;
  menuBtn.setAttribute("aria-expanded", String(open));
}

async function setMode(next) {
  notice = { text: "", link: false }; // any tap on a mode dismisses an old message
  if (next === mode) { renderControls(); return; }
  if (next === "listen") {
    const ok = await startListening();
    if (!ok) { renderControls(); return; }
  } else {
    stopListening();
    notice = { text: "", link: false };
  }
  mode = next;
  renderControls();
}

async function start() {
  running = true;
  gate.hidden = true;
  menuBtn.hidden = false;
  showBar(true);
  renderControls();
  statusEl.focus(); // the START button just vanished: put focus (and the announcement) on the status
  if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
  keepAwake();
  connectShow();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
}

function stop() {
  running = false;
  cancelAnimationFrame(raf);
  stopListening();
  mode = "follow";
  if (es) { es.close(); es = null; }
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  light.style.background = "#000";
  menuBtn.hidden = true;
  bar.hidden = true;
  gate.hidden = false;
  $("#start").focus();
}

$("#start").addEventListener("click", start);
$("#stop").addEventListener("click", stop);
menuBtn.addEventListener("click", () => showBar(!barOpen));
light.addEventListener("click", () => { if (running) showBar(!barOpen); });
document.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
document.querySelectorAll("[data-pulse]").forEach((b) => b.addEventListener("click", () => {
  pulseMode = b.dataset.pulse;
  store.set("firebird.light.pulse", pulseMode);
  renderControls();
}));
addEventListener("pagehide", stopListening);

if (!window.isSecureContext) setNote(gateNote, "Mic listening and keeping the screen on need the secure link.", true);
renderControls();
