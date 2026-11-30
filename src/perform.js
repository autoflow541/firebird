// Perform view: the stage screen for playing live. Operator window only.
//
// Design rules for a screen you read from six feet away with your hands full:
//   * one thing is huge (the live scene), everything else is big and labelled
//   * every action has a key AND a MIDI target (see midi.js), so a footswitch
//     can do it without touching the laptop
//   * the safe direction is instant, the unsafe direction is deliberate:
//     blackout ENGAGES on one press, RELEASES only on a second press within 2.5 s
//
// Also owns the shared performance actions (tap, the-one, launch timing, next
// scene) so the buttons, keys, Perform pads and MIDI all do exactly the same thing.

(function () {
  "use strict";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const send = (c) => window.showControl.command(c);

  const SCENES = ["INTRO", "HEAVY", "BREAKDOWN", "AMBIENT"];
  const QUANT = ["off", "beat", "bar"];
  const QUANT_HINT = {
    off: "Scenes change the instant you press",
    beat: "Scenes launch on the next beat",
    bar: "Scenes launch on the next bar"
  };
  const RELEASE_WINDOW_MS = 2500;
  const STORE_KEY = "firebird.quantize";

  const tapper = window.FirebirdTempo.makeTapper();
  let st = null;
  let isOpen = false;
  let lastFocus = null;
  let releaseUntil = 0;
  let releaseTimer = 0;
  let restored = false;

  const store = {
    get() { try { return localStorage.getItem(STORE_KEY); } catch { return null; } },
    set(v) { try { localStorage.setItem(STORE_KEY, v); } catch {} }
  };

  // A brief visual acknowledgement on a button (a tap has no other feedback).
  function ack(el) {
    if (!el) return;
    el.classList.add("ack");
    setTimeout(() => el.classList.remove("ack"), 140);
  }

  // ---- shared actions ----------------------------------------------------
  function tap() {
    const bpm = tapper.tap(performance.now());
    if (bpm) send({ action: "bpm", value: bpm });
    send({ action: "beatSnap", value: "beat" }); // the tap IS a beat: align the grid to it
    ack($("#pfTap")); ack($("#tap"));
  }
  function downbeat() {
    send({ action: "beatSnap", value: "bar" }); // this moment is beat 1
    ack($("#pfOne")); ack($("#downbeat"));
  }
  function setQuantize(mode) {
    if (!QUANT.includes(mode)) return;
    store.set(mode);
    send({ action: "quantize", value: mode });
  }
  function cycleQuantize() {
    const cur = (st && st.quantize) || "off";
    setQuantize(QUANT[(QUANT.indexOf(cur) + 1) % QUANT.length]);
  }
  // Step relative to what is already queued, so two quick footswitch taps go
  // two scenes ahead instead of both pointing at the same next one.
  function nextScene(dir) {
    const base = (st && st.pending && st.pending.scene) || (st && st.scene) || SCENES[0];
    const i = Math.max(0, SCENES.indexOf(base));
    send({ action: "scene", value: SCENES[(i + dir + SCENES.length) % SCENES.length] });
  }
  function blackoutPad() {
    if (!st) return;
    if (!st.blackout) { send({ action: "blackout", value: true }); return; } // safe direction: instant
    const now = performance.now();
    if (now < releaseUntil) {                                                // second press: release
      releaseUntil = 0;
      send({ action: "blackout", value: false });
    } else {                                                                 // first press: arm
      releaseUntil = now + RELEASE_WINDOW_MS;
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(renderPerform, RELEASE_WINDOW_MS + 100);
    }
    renderPerform();
  }

  // ---- open / close ------------------------------------------------------
  const view = () => $("#perform");
  const background = () => [$("header.topbar"), $("main")].filter(Boolean);

  function open() {
    if (isOpen) return;
    isOpen = true;
    lastFocus = document.activeElement;
    background().forEach((el) => { el.inert = true; });
    view().hidden = false;
    document.body.classList.add("perform-open");
    renderPerform();
    const live = $(".pf-pad.live", view()) || $("#pfExit");
    live.focus();
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    view().hidden = true;
    document.body.classList.remove("perform-open");
    background().forEach((el) => { el.inert = false; });
    releaseUntil = 0;
    // Return to whatever opened the view. If nothing in particular had focus (it was
    // opened with the P key, so focus was on <body>), land on the PERFORM button so a
    // keyboard user keeps their place instead of restarting from the top of the page.
    const real = lastFocus && lastFocus !== document.body && lastFocus !== document.documentElement && document.contains(lastFocus);
    const back = real ? lastFocus : $("#performBtn");
    if (back && back.focus) back.focus();
  }
  const toggle = () => (isOpen ? close() : open());

  // ---- rendering ---------------------------------------------------------
  function chips() {
    const ableton = st && st.ableton;
    const link = ableton && ableton.link;
    const clock = ableton && ableton.connected ? ["ok", "CLOCK ABLETON"]
      : link && link.enabled ? ["ok", "CLOCK LINK"] : ["off", "CLOCK FREE-RUN"];
    const midiText = ($("#midiState") || {}).textContent || "";
    const midi = /^●/.test(midiText) ? ["ok", midiText.replace(/^●\s*/, "").toUpperCase()] // "1 MIDI INPUT"
      : /blocked|not available/i.test(midiText) ? ["warn", "MIDI UNAVAILABLE"] : ["off", "NO MIDI"];
    const pj = $("#projectorStatus");
    const projector = pj && pj.classList.contains("live") ? ["ok", "PROJECTOR LIVE"]
      : pj && pj.classList.contains("warn") ? ["warn", "PROJECTOR SCREEN LOST"] : ["off", "PROJECTOR OFF"];
    return [clock, midi, projector];
  }

  function renderPerform() {
    if (!isOpen || !st) return;
    const v = view();
    const black = !!st.blackout;
    const pending = st.pending && st.pending.scene;
    const mode = st.quantize || "off";

    $("#pfSong").textContent = st.song || "Firebird";
    v.classList.toggle("is-blackout", black);
    const scene = $("#pfScene");
    scene.textContent = black ? "BLACKOUT" : st.scene;
    scene.dataset.look = black ? "BLACKOUT" : st.scene;
    $("#pfBpm").textContent = st.bpm;
    $$("#pfBeats i").forEach((dot, i) => {
      dot.classList.toggle("on", i + 1 === st.pulse);
      dot.classList.toggle("one", i === 0);
    });

    let next = QUANT_HINT[mode];
    if (pending) {
      const when = mode === "bar" ? `in ${5 - st.pulse} beat${5 - st.pulse === 1 ? "" : "s"}` : "next beat";
      next = `NEXT · ${pending} · ${when}`;
    }
    const nextEl = $("#pfNext");
    nextEl.textContent = next;
    nextEl.classList.toggle("is-pending", !!pending);

    $$(".pf-pad[data-pad]", v).forEach((pad) => {
      const name = pad.dataset.pad;
      const live = name === st.scene;
      const queued = name === pending;
      pad.classList.toggle("live", live);
      pad.classList.toggle("pending", queued);
      const n = SCENES.indexOf(name) + 1;
      pad.setAttribute("aria-label", `Scene ${n}, ${name}${live ? ", live" : ""}${queued ? ", launching next" : ""}`);
    });

    const bp = $("#pfBlack");
    const armed = black && performance.now() < releaseUntil;
    bp.classList.toggle("engaged", black);
    bp.classList.toggle("armed", armed);
    $(".pf-name", bp).textContent = armed ? "PRESS AGAIN TO RELEASE" : black ? "BLACKOUT ON" : "BLACKOUT";
    $(".pf-sub", bp).textContent = armed ? "Bring the show back" : black ? "Press twice to release" : "Instant";
    bp.setAttribute("aria-label", armed ? "Blackout is on. Press again to release it" : black ? "Blackout is on. Press twice to release it" : "Blackout, instant");

    $$(".pf-quant button", v).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.q === mode)));

    $("#pfChips").innerHTML = chips().map(([level, text]) =>
      `<li class="pf-chip ${level}"><span aria-hidden="true">${level === "ok" ? "●" : level === "warn" ? "▲" : "○"}</span> ${text}</li>`
    ).join("");
  }

  // Console-side bits that follow the state even when Perform is closed.
  function renderConsole() {
    const sel = $("#quantize");
    if (sel && st && document.activeElement !== sel && sel.value !== st.quantize) sel.value = st.quantize;
    const pending = st && st.pending && st.pending.scene;
    $$("#scenes [data-scene]").forEach((b) => b.classList.toggle("pending", b.dataset.scene === pending));
  }

  function onState(next) {
    st = next;
    if (!restored) {
      restored = true; // bring back the launch timing you were using last gig
      const saved = store.get();
      if (QUANT.includes(saved) && saved !== st.quantize) send({ action: "quantize", value: saved });
    }
    renderConsole();
    renderPerform();
  }

  // ---- wiring ------------------------------------------------------------
  function typing(e) { return ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName); }

  // Capture phase + stopImmediatePropagation so nothing else (deck Q–I keys, the
  // console's arrow/Space handlers) also reacts while the stage view is up.
  function onKeyDown(e) {
    if (!isOpen || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    let handled = true;
    if (k === "Escape") close();
    else if (k === "Tab") {
      const f = $$("button:not([hidden])", view());
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { first.focus(); }
      else handled = false;
    }
    else if (e.code === "Space") send({ action: "blackout", value: true }); // panic: always engage, never click a pad
    else if (/^[1-4]$/.test(k)) send({ action: "scene", value: SCENES[Number(k) - 1] });
    else if (k === "5") send({ action: "scene", value: "BLACKOUT" });
    else if (k === "ArrowRight") nextScene(1);
    else if (k === "ArrowLeft") nextScene(-1);
    else if (k === "t" || k === "T") tap();
    else if (k === "d" || k === "D") downbeat();
    else if (k === "q" || k === "Q") cycleQuantize();
    else handled = false;
    if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  // A focused <button> activates on Space KEYUP; cancel that so Space only ever
  // means blackout in this view.
  function onKeyUp(e) {
    if (isOpen && e.code === "Space") { e.preventDefault(); e.stopImmediatePropagation(); }
  }

  // Registered at load, not at DOMContentLoaded, so these always run before the
  // console's own key handlers (renderer.js) even for events fired straight at window.
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  // Open from the console with P (never while typing in a field).
  window.addEventListener("keydown", (e) => {
    if (isOpen || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.key === "p" || e.key === "P") && view()) { e.preventDefault(); open(); }
  });

  function init() {
    if (!view()) return;
    $("#performBtn")?.addEventListener("click", open);
    $("#pfExit").addEventListener("click", close);
    $("#pfTap").addEventListener("click", tap);
    $("#pfOne").addEventListener("click", downbeat);
    $("#pfBlack").addEventListener("click", blackoutPad);
    $("#tap")?.addEventListener("click", tap);
    $("#downbeat")?.addEventListener("click", downbeat);
    $("#quantize")?.addEventListener("change", (e) => setQuantize(e.target.value));
    view().addEventListener("click", (e) => {
      const pad = e.target.closest(".pf-pad[data-pad]");
      if (pad) send({ action: "scene", value: pad.dataset.pad });
      const q = e.target.closest(".pf-quant button");
      if (q) setQuantize(q.dataset.q);
    });
    // Chips read other panels' status text, so refresh them while the view is up.
    setInterval(() => { if (isOpen) renderPerform(); }, 1000);

    window.showControl.onState(onState);
    if (window.showControl.getState) window.showControl.getState().then(onState).catch(() => {});
  }

  window.FirebirdPerform = { tap, downbeat, cycleQuantize, nextScene, toggle, open, close, isOpen: () => isOpen };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
