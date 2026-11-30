// MIDI input + MIDI-learn (Web MIDI API). Bind any pad/key/knob on a controller
// (e.g. an Ableton Push 2) to Firebird actions. Bindings persist in localStorage.
//
// SAFETY: MIDI can trigger the SAFE direction of blackout (engage) and drive
// visuals/master, but it is never offered a blackout-release or laser-arm target
// — those stay deliberate local actions.

(function () {
  const cmd = (c) => window.showControl.command(c);
  const MM = window.FirebirdMidiMap; // pure decode / press detection (src/midimap.js)
  const perform = (fn) => () => { const p = window.FirebirdPerform; if (p) p[fn](); };

  // Learnable targets. kind "trigger" fires once on a PRESS (note on, program change,
  // or a CC crossing up through 64 — so a footswitch's release does nothing); "value"
  // maps a CC 0..127 to 0..100.
  const TARGETS = [
    // Playing live: step through the scenes with a foot, keep the tempo, align the bar.
    { id: "sceneNext", label: "Scene · Next (footswitch)", kind: "trigger", fire: () => { const p = window.FirebirdPerform; if (p) p.nextScene(1); } },
    { id: "scenePrev", label: "Scene · Previous (footswitch)", kind: "trigger", fire: () => { const p = window.FirebirdPerform; if (p) p.nextScene(-1); } },
    { id: "tap", label: "Tap tempo", kind: "trigger", fire: perform("tap") },
    { id: "downbeat", label: "THE ONE (set this beat as beat 1)", kind: "trigger", fire: perform("downbeat") },
    { id: "quantize", label: "Launch timing · cycle (immediate / beat / bar)", kind: "trigger", fire: perform("cycleQuantize") },
    { id: "perform", label: "Perform view · open / close", kind: "trigger", fire: perform("toggle") },
    { id: "sceneIntro", label: "Scene · Intro", kind: "trigger", fire: () => cmd({ action: "scene", value: "INTRO" }) },
    { id: "sceneHeavy", label: "Scene · Heavy", kind: "trigger", fire: () => cmd({ action: "scene", value: "HEAVY" }) },
    { id: "sceneBreak", label: "Scene · Breakdown", kind: "trigger", fire: () => cmd({ action: "scene", value: "BREAKDOWN" }) },
    { id: "sceneAmbient", label: "Scene · Ambient", kind: "trigger", fire: () => cmd({ action: "scene", value: "AMBIENT" }) },
    { id: "blackout", label: "Master Blackout (engage)", kind: "trigger", fire: () => cmd({ action: "blackout", value: true }) },
    { id: "cueBack", label: "Cue ← Back", kind: "trigger", fire: () => cmd({ action: "stepCue", value: -1 }) },
    { id: "cueGo", label: "Cue Go →", kind: "trigger", fire: () => cmd({ action: "stepCue", value: 1 }) },
    { id: "play", label: "Transport play/stop", kind: "trigger", fire: () => cmd({ action: "togglePlay" }) },
    { id: "master", label: "Master level (knob)", kind: "value", fire: (v) => cmd({ action: "master", value: Math.round(v / 127 * 100) }) },
    { id: "brightness", label: "Visual brightness (knob)", kind: "value", fire: (v) => cmd({ action: "visual", key: "brightness", value: Math.round(v / 127 * 100) }) },
    { id: "speed", label: "Visual speed (knob)", kind: "value", fire: (v) => cmd({ action: "visual", key: "speed", value: Math.round(v / 127 * 100) }) },
    // Audience lights (DMX fixtures): bulk controls over every patched fixture.
    { id: "lightsAmt", label: "Lights · reactivity depth (knob)", kind: "value", fire: (v) => cmd({ action: "lights", key: "amt", value: Math.round(v / 127 * 100) }) },
    { id: "lightsLevel", label: "Lights · level (knob)", kind: "value", fire: (v) => cmd({ action: "lights", key: "level", value: Math.round(v / 127 * 100) }) },
    { id: "lightsFlash", label: "Lights · flash-to-beat on/off", kind: "trigger", fire: () => cmd({ action: "lights", key: "flash", value: !(window.state && window.state.dmx && window.state.dmx.flash) }) },
    { id: "lightsBeat", label: "Lights · react to BEAT", kind: "trigger", fire: () => cmd({ action: "lights", key: "react", value: "beat" }) },
    { id: "lightsFlashOn", label: "Lights · FLASH on beat (rate-limited)", kind: "trigger", fire: () => cmd({ action: "lights", key: "react", value: "flash" }) },
    { id: "lightsLevelMode", label: "Lights · react to SOUND level", kind: "trigger", fire: () => cmd({ action: "lights", key: "react", value: "level" }) },
    { id: "lightsBass", label: "Lights · react to BASS", kind: "trigger", fire: () => cmd({ action: "lights", key: "react", value: "bass" }) },
    { id: "lightsSteady", label: "Lights · steady (no reaction)", kind: "trigger", fire: () => cmd({ action: "lights", key: "react", value: "none" }) },
    // Clip deck: fire a whole column, or stop everything.
    ...Array.from({ length: 8 }, (_, i) => ({ id: "col" + (i + 1), label: "Clips · fire column " + (i + 1), kind: "trigger", fire: () => deckOp({ op: "column", col: i }) })),
    { id: "clipStop", label: "Clips · stop all", kind: "trigger", fire: () => deckOp({ op: "stopAll" }) }
  ];

  // Ops go through deck.js so the operator's grid + preview update too.
  const deckOp = (o) => (window.firebirdDeckOp ? window.firebirdDeckOp(o) : window.showControl.deckOp(o));

  // Ableton Push 2 pad grid (notes 36..99, 8x8, bottom-left = 36): pad row = layer from the
  // bottom, pad column = clip column. Opt-in; persisted.
  let padGrid = localStorage.getItem("firebird.midi.pads") === "1";
  const PUSH_FIRST = 36, PUSH_LAST = 99;

  let bindings = {};
  try {
    const raw = JSON.parse(localStorage.getItem("firebird.midi") || "{}");
    // Older saves stored { cc, number }; keep them working under the new shape.
    for (const id of Object.keys(raw)) { const b = MM.normalizeBinding(raw[id]); if (b) bindings[id] = b; }
  } catch {}
  let learning = null;
  const presses = MM.makePressDetector();

  const save = () => localStorage.setItem("firebird.midi", JSON.stringify(bindings));
  const $ = (s) => document.querySelector(s);
  const setStatus = (t) => { const el = $("#midiState"); if (el) el.textContent = t; };

  function render() {
    const list = $("#midiList");
    if (!list) return;
    list.innerHTML = TARGETS.map((t) => {
      const label = MM.label(bindings[t.id]);
      return `<div class="midi-row"><span>${t.label}</span><b class="midi-bind">${label}</b>` +
        `<button data-learn="${t.id}" class="soft${learning === t.id ? " active" : ""}">${learning === t.id ? "PRESS A CONTROL…" : "LEARN"}</button></div>`;
    }).join("");
  }

  function onMessage(msg) {
    const ev = MM.decode(msg.data);
    if (!ev) return;

    if (learning) {
      const target = TARGETS.find((t) => t.id === learning);
      // Bind on the PRESS. Ignore the release that follows the last press, and a
      // trigger waits for the pedal to go down rather than binding to its release.
      if (ev.type === "note" && !ev.down) return;
      if (ev.type === "cc" && target && target.kind === "trigger" && !ev.down) return;
      bindings[learning] = { type: ev.type, number: ev.number };
      learning = null; save(); render();
      return;
    }
    // Stateful (a CC press is reported once), so ask exactly once per message.
    const press = presses.isPress(ev);
    if (padGrid && ev.type === "note" && ev.down && ev.number >= PUSH_FIRST && ev.number <= PUSH_LAST) {
      const i = ev.number - PUSH_FIRST;
      deckOp({ op: "trigger", layer: Math.floor(i / 8), col: i % 8 });
      return;
    }
    for (const t of TARGETS) {
      if (!MM.matches(bindings[t.id], ev)) continue;
      if (t.kind === "value") { if (ev.type === "cc") t.fire(ev.value); else if (press) t.fire(127); }
      else if (press) t.fire();
    }
  }

  async function init() {
    if (!navigator.requestMIDIAccess) { setStatus("Web MIDI not available"); render(); return; }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      const attach = () => {
        let n = 0;
        access.inputs.forEach((inp) => { inp.onmidimessage = onMessage; n++; });
        setStatus(n ? `● ${n} MIDI input${n > 1 ? "s" : ""}` : "No MIDI inputs");
      };
      attach();
      access.onstatechange = attach;
    } catch (error) { setStatus("MIDI blocked: " + error.message); }
    render();
  }

  window.addEventListener("DOMContentLoaded", () => {
    $("#midiList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-learn]");
      if (!btn) return;
      learning = learning === btn.dataset.learn ? null : btn.dataset.learn;
      render();
    });
    $("#midiClear")?.addEventListener("click", () => { bindings = {}; save(); render(); });
    const pg = $("#midiPads");
    if (pg) { pg.checked = padGrid; pg.addEventListener("change", () => { padGrid = pg.checked; localStorage.setItem("firebird.midi.pads", padGrid ? "1" : "0"); }); }
    init();
  });
})();
