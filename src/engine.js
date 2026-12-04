// Firebird Show Control — pure state engine (no Electron / no sockets).
//
// This module is deliberately dependency-free so the safety-critical logic can be
// unit-tested with plain `node` (see test/engine.test.js). main.js owns a single
// mutable `state`, feeds it commands via applyCommand(), and turns the result
// into real output with deriveOutputs() -> the single hardware "gate".
//
// SAFETY MODEL (see SAFETY.md):
//   * blackout LATCHES. Nothing except an explicit, authorized blackout release
//     turns it off — not a scene change, not a timeline cue, not a remote button.
//   * blackout OVERRIDES at the output boundary: deriveOutputs() forces every
//     controllable output to its safe value while blackout is engaged, regardless
//     of what scene/preset/master the rest of the state requests.
//   * The SAFE direction (engage blackout) is available to every source. The
//     UNSAFE direction (release blackout, arm laser, open projector) is
//     local-operator-only unless config explicitly widens it.
//   * The laser can never be armed by software alone: arming also requires a
//     hardware interlock signal (state.laser.interlock), which defaults false.

const dmx = require("./dmx");

const SCENES = ["INTRO", "HEAVY", "BREAKDOWN", "AMBIENT", "BLACKOUT"];

// Scene -> Blaize preset. BLACKOUT intentionally has no preset (handled by gate).
const PRESET_BY_SCENE = { INTRO: 0, HEAVY: 10, BREAKDOWN: 20, AMBIENT: 26 };

const VISUAL_LIMITS = {
  preset: [0, 31], speed: [0, 100], size: [0, 100],
  brightness: [0, 100], strobe: [0, 100], shading: [0, 100],
  // Blaize colour bank (tcp_notes.txt C32): 0 red, 1 yellow, 2 green, 3 cyan,
  // 4 blue, 5 magenta, 6 white, 7 random.
  color: [0, 7]
};

// Blaize channel numbers for continuous visual params (preset select is special).
const BLAIZE_CH = { speed: 44, size: 45, brightness: 46, strobe: 47, shading: 50 };
const BLAIZE_MULTICOLOR_CH = 36;
const BLAIZE_BLACKOUT_CH = 37;
const BLAIZE_COLOR_CH = 32;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function initialState() {
  return {
    scene: "INTRO",
    blackout: false, // latching; see SAFETY.md
    playing: false,
    song: "Firebird",
    bpm: 128,
    beat: 1,
    elapsed: 0,
    audioReactive: true,
    master: 82,
    // Live-play launch timing. quantize: "off" | "beat" | "bar" — when not "off", a
    // scene pressed by the local operator or remote is staged in `pending` and lands
    // on the next beat / bar line instead of instantly. `pulse` is the beat-in-bar
    // (1..4) of the free-running beat clock; it keeps counting with no transport.
    quantize: "off",
    pending: null, // { scene } | null
    pulse: 1,
    clockSource: "ableton", // overwritten from config by main.js
    blaize: {
      connected: false, host: "127.0.0.1", port: 17017,
      preset: 0, speed: 30, size: 50, brightness: 100, strobe: 0, shading: 0, multicolor: false,
      color: null // null = leave Blaize's own colour alone until the operator picks one
    },
    ableton: {
      connected: false, host: "", port: 42070, feedbackPort: 42071,
      lastMessage: "Waiting for Ableton", lastSeen: 0
    },
    // Kinect depth-FX layer (Processing sketch FirebirdDepthFX). trails =
    // feedback persistence 0..0.99 (higher = longer tracers); colorSpeed = hue
    // cycle rate; near/far = depth window in mm that isolates the performer.
    depthfx: { enabled: true, trails: 0.85, colorSpeed: 1.0, near: 500, far: 2500, mirror: true },
    laser: {
      // enabled: software master switch (config LASER_ENABLED). interlock: live
      // hardware safety signal. armed: operator has armed AND both above are true.
      // output: which transport the beam control uses — "none" | "dmx" | "ilda".
      // (DMX = Art-Net direct; ILDA = via an ILDA DAC/laser-software bridge.)
      // requireInterlock: if true, Firebird also needs a wired hardware-interlock
      // signal to arm. Set false when the laser's own KEY is the hardware guard
      // (config LASER_REQUIRE_INTERLOCK). Either way blackout kills the beam and
      // only the local operator can arm.
      // fx: 0..100 sound/operator modulation of an ARMED beam (intensity/energy).
      // Applies only when armed; blackout (which disarms) forces it to 0.
      enabled: false, interlock: false, armed: false, output: "none", requireInterlock: true, fx: 0
    },
    // DMX output for the audience lights (dmx.js). main.js owns the transport; this is
    // just what the operator can see/set. flash = "flash to beat" allowed (rate-limited).
    dmx: { output: "none", port: "", connected: false, error: "", flash: true },
    // Fixtures ship UNPATCHED (enabled:false, addr 0) so a fresh install never writes
    // DMX over another device's channels (e.g. the laser). The operator patches them.
    fixtures: [
      Object.assign(dmx.normalizeFixture({ id: "washL", name: "Wash L", profile: "rgb", level: 76, color: "#ec325d" }, 0), { type: "RGB" }),
      Object.assign(dmx.normalizeFixture({ id: "washR", name: "Wash R", profile: "rgb", level: 76, color: "#7357ff" }, 1), { type: "RGB" }),
      Object.assign(dmx.normalizeFixture({ id: "beam", name: "Center Beam", profile: "dimrgb", level: 64, color: "#f1b947" }, 2), { type: "Dimmer + RGB" }),
      { id: "laser", name: "Laser", type: "Safe hold", level: 0, color: "#54e19b", locked: true, enabled: false, addr: 0, profile: "dimmer", map: "", react: "none", amt: 0 }
    ],
    cueIndex: 0,
    cues: [
      { time: 0, scene: "INTRO", note: "Logo / low haze" },
      { time: 18, scene: "HEAVY", note: "Full band entrance" },
      { time: 48, scene: "BREAKDOWN", note: "Half-time pulse" },
      { time: 76, scene: "AMBIENT", note: "Wide violet wash" },
      { time: 104, scene: "BLACKOUT", note: "End hit" }
    ]
  };
}

// Which sources may perform the UNSAFE direction of each action. The SAFE
// direction (engaging blackout, turning the laser OFF, blanking the projector)
// is always allowed from anywhere.
function canRelease(source, state, config) {
  if (source === "local") return true;
  if (source === "osc") return !!config.ALLOW_OSC_BLACKOUT_RELEASE;
  if (source === "remote") return !!config.ALLOW_REMOTE_BLACKOUT_RELEASE;
  return false;
}

const QUANTIZE_MODES = ["off", "beat", "bar"];

// Stage a scene's look (never touches blackout — see SAFETY MODEL above).
function applyScene(state, scene) {
  state.scene = scene;
  if (PRESET_BY_SCENE[scene] !== undefined) state.blaize.preset = PRESET_BY_SCENE[scene];
}

// Should this scene command wait for the beat? Only a human at the console or the
// phone: Ableton (osc) is already musically timed, so delaying it would put the
// look BEHIND the song, and timeline cues are timed by the clock itself. While a
// blackout is latched there is nothing to see, so the scene is staged right away.
function shouldQuantize(state, source) {
  return state.quantize !== "off" && !state.blackout && (source === "local" || source === "remote");
}

// Called by main.js on every beat of the free-running beat clock, with the
// beat-in-bar (1..4). Releases a pending scene on the next beat ("beat") or the
// next bar line ("bar"). Returns true when a scene was launched, so the caller
// knows outputs changed.
function beatBoundary(state, beatInBar) {
  state.pulse = beatInBar;
  const p = state.pending;
  if (!p) return false;
  if (state.quantize === "bar" && beatInBar !== 1) return false;
  applyScene(state, p.scene);
  state.pending = null;
  return true;
}

// Apply one command to `state` (mutating it). Returns a short list of human log
// lines describing anything notable (e.g. an ignored unauthorized action).
// `cmd` must carry `action`; `cmd.source` is "local" | "remote" | "osc" (default
// "local"). `config` supplies the authorization policy + clock authority.
// Actions the sound-reactive engine is ever allowed to perform. Audio must be
// able to drive the LOOK but never black the stage out or touch the laser.
const SOUND_ALLOWED = new Set(["visual", "master", "depthfx"]);

function applyCommand(state, cmd, config) {
  const source = cmd.source || "local";
  const log = [];

  if (source === "sound") {
    // Sound may drive visuals/master/depthfx, and may MODULATE an armed laser
    // (key "fx" only). It can never arm the laser, change its output/interlock,
    // or engage blackout — those stay human + hardware.
    const okLaserFx = cmd.action === "laser" && cmd.key === "fx";
    if (!SOUND_ALLOWED.has(cmd.action) && !okLaserFx) {
      log.push(`blocked '${cmd.action}' from source 'sound' (not permitted for sound)`);
      return log;
    }
  }

  switch (cmd.action) {
    case "blackout": {
      // Latching. Engaging is always allowed; releasing is authorization-gated.
      const want = cmd.value ?? !state.blackout;
      if (want) {
        state.blackout = true;
        state.laser.armed = false; // blackout disarms the laser, always
      } else if (canRelease(source, state, config)) {
        state.blackout = false;
      } else {
        log.push(`blocked blackout release from '${source}' (not authorized)`);
      }
      break;
    }
    case "panic": {
      state.blackout = true;
      state.laser.armed = false;
      break;
    }
    case "scene": {
      const scene = String(cmd.value).toUpperCase();
      if (!SCENES.includes(scene)) break;
      if (scene === "BLACKOUT") {
        // Blackout is NEVER quantized or queued: the safe direction is always instant.
        state.blackout = true;
        state.laser.armed = false;
      } else if (scene !== state.scene && shouldQuantize(state, source)) {
        // Stage it; the beat clock launches it. A later press replaces it.
        state.pending = { scene };
      } else {
        // A scene NEVER releases a latched blackout. It only stages the look that
        // will appear once blackout is (deliberately) released. Pressing the scene
        // that is already live also cancels anything pending.
        applyScene(state, scene);
        state.pending = null;
      }
      break;
    }
    case "quantize": {
      // Launch timing is a performance setting, not a safety one, so the local
      // operator and the phone remote may change it. Sound and OSC may not.
      if (source !== "local" && source !== "remote") { log.push(`blocked quantize from '${source}'`); break; }
      const mode = String(cmd.value);
      if (!QUANTIZE_MODES.includes(mode)) break;
      state.quantize = mode;
      // Never strand a staged scene: turning quantize off launches it now.
      if (mode === "off" && state.pending) { applyScene(state, state.pending.scene); state.pending = null; }
      break;
    }
    case "togglePlay":
      state.playing = !state.playing;
      break;
    case "transport":
      state.playing = Boolean(cmd.value);
      break;
    case "bpm":
      state.bpm = clamp(Number(cmd.value) || state.bpm, 30, 300);
      break;
    case "master":
      state.master = clamp(Number(cmd.value), 0, 100);
      break;
    case "audioReactive":
      state.audioReactive = Boolean(cmd.value);
      break;
    case "seek":
      state.elapsed = Math.max(0, Number(cmd.value) || 0);
      break;
    case "stepCue": {
      const index = clamp(state.cueIndex + (Number(cmd.value) || 1), 0, state.cues.length - 1);
      state.cueIndex = index;
      state.elapsed = state.cues[index].time;
      const scene = state.cues[index].scene;
      if (scene === "BLACKOUT") state.blackout = true;
      else state.scene = scene;
      break;
    }
    case "fixture": {
      const fixture = state.fixtures.find((item) => item.id === cmd.id);
      if (!fixture || fixture.locked || !cmd.value || typeof cmd.value !== "object") break;
      const v = cmd.value;
      // Anyone allowed to drive visuals may change a fixture's LOOK (level, colour, reactivity).
      const look = dmx.normalizeFixture({ ...fixture, ...v, enabled: fixture.enabled, addr: fixture.addr, profile: fixture.profile, map: fixture.map, id: fixture.id }, 0);
      if (v.level !== undefined) fixture.level = look.level;
      if (v.color !== undefined) fixture.color = look.color;
      if (v.react !== undefined) fixture.react = look.react;
      if (v.amt !== undefined) fixture.amt = look.amt;
      // The PATCH (address / profile / enabled / name) decides which DMX slots we write:
      // local operator only.
      if (source === "local") {
        const patched = dmx.normalizeFixture({ ...fixture, ...v, id: fixture.id }, 0);
        if (v.name !== undefined) fixture.name = patched.name;
        if (v.profile !== undefined) { fixture.profile = patched.profile; fixture.type = patched.type; }
        if (v.map !== undefined || v.profile !== undefined) fixture.map = patched.map;
        if (v.addr !== undefined) fixture.addr = patched.addr;
        if (v.enabled !== undefined || v.addr !== undefined) fixture.enabled = !!(v.enabled !== undefined ? v.enabled : fixture.enabled) && fixture.addr >= 1;
      } else if (["name", "profile", "map", "addr", "enabled"].some((k) => v[k] !== undefined)) {
        log.push(`blocked fixture patch change from '${source}' (local operator only)`);
      }
      break;
    }
    case "fixtureAdd": {
      if (source !== "local") { log.push(`blocked fixtureAdd from '${source}'`); break; }
      if (state.fixtures.length >= 32) break;
      let n = state.fixtures.length + 1;
      while (state.fixtures.some((f) => f.id === "fx" + n)) n++;
      state.fixtures.push(dmx.normalizeFixture({ id: "fx" + n, name: "Fixture " + n, profile: "rgb" }, n - 1));
      break;
    }
    case "fixtureRemove": {
      if (source !== "local") { log.push(`blocked fixtureRemove from '${source}'`); break; }
      const i = state.fixtures.findIndex((f) => f.id === cmd.id && !f.locked);
      if (i >= 0) state.fixtures.splice(i, 1);
      break;
    }
    case "lights": {
      // Bulk look controls for the audience lights (Push 2 knobs / pads, phone remote):
      //   key "amt"   0..100 -> reactivity depth on every enabled fixture
      //   key "level" 0..100 -> level on every enabled fixture
      //   key "react" <mode> -> reactivity source on every enabled fixture
      //   key "flash" bool   -> allow flash-to-beat (still hard-limited to MAX_FLASH_HZ)
      const val = Number(cmd.value);
      for (const f of state.fixtures) {
        if (f.locked || !f.enabled) continue;
        if (cmd.key === "amt" && Number.isFinite(val)) f.amt = clamp(val / 100, 0, 1);
        else if (cmd.key === "level" && Number.isFinite(val)) f.level = clamp(val, 0, 100);
        else if (cmd.key === "react" && dmx.REACT_MODES.includes(String(cmd.value))) f.react = String(cmd.value);
      }
      if (cmd.key === "flash") state.dmx.flash = Boolean(cmd.value);
      break;
    }
    case "visual": {
      if (cmd.key === "multicolor") {
        state.blaize.multicolor = Boolean(cmd.value);
      } else if (VISUAL_LIMITS[cmd.key]) {
        const [min, max] = VISUAL_LIMITS[cmd.key];
        state.blaize[cmd.key] = clamp(Math.round(Number(cmd.value)), min, max);
      }
      break;
    }
    case "depthfx": {
      // Kinect depth-FX params. Purely visual; blackout still blanks the layer
      // (enforced in deriveOutputs), so these can come from any source safely.
      const d = state.depthfx;
      const limits = { trails: [0, 0.99], colorSpeed: [0, 10], near: [0, 8000], far: [0, 8000] };
      if (cmd.key === "enabled") d.enabled = Boolean(cmd.value);
      else if (cmd.key === "mirror") d.mirror = Boolean(cmd.value);
      else if (limits[cmd.key]) { const [mn, mx] = limits[cmd.key]; d[cmd.key] = clamp(Number(cmd.value), mn, mx); }
      break;
    }
    case "laser": {
      // Arming is local-only and requires the software master switch AND a live
      // hardware interlock AND no active blackout. Disarming is always allowed.
      if (cmd.key === "interlock") {
        state.laser.interlock = Boolean(cmd.value); // set by the hardware bridge
        if (!state.laser.interlock) state.laser.armed = false;
      } else if (cmd.key === "fx") {
        // Modulate the beam's intensity/energy. Only meaningful while ARMED, so
        // sound/operator can move the laser but never turn it on from off, and a
        // blackout (which disarms) stops the modulation too.
        if (state.laser.armed) state.laser.fx = clamp(Number(cmd.value), 0, 100);
      } else if (cmd.key === "output") {
        // Selecting the transport (ILDA/DMX/OFF) is local-only and always
        // DISARMS first — you never hot-swap the output path on a live beam.
        const mode = String(cmd.value);
        if (source !== "local") {
          log.push(`blocked laser output change from '${source}' (local operator only)`);
        } else if (["none", "dmx", "ilda", "shownet"].includes(mode)) {
          state.laser.armed = false;
          state.laser.output = mode;
        }
      } else if (cmd.key === "arm") {
        const want = Boolean(cmd.value);
        if (!want) {
          state.laser.armed = false;
        } else if (source !== "local") {
          log.push(`blocked laser arm from '${source}' (local operator only)`);
        } else if (!state.laser.enabled) {
          log.push("blocked laser arm (LASER_ENABLED is false)");
        } else if (state.laser.requireInterlock && !state.laser.interlock) {
          log.push("blocked laser arm (hardware interlock not present)");
        } else if (state.laser.output === "none") {
          log.push("blocked laser arm (no output selected — pick ILDA or DMX)");
        } else if (state.blackout) {
          log.push("blocked laser arm (blackout engaged)");
        } else {
          state.laser.armed = true;
        }
      }
      break;
    }
    default:
      // Unknown action: ignore silently (do not crash the show on bad input).
      break;
  }
  return log;
}

// Advance the internal timeline by `dt` seconds. Only meaningful when Firebird is
// the clock (CLOCK_SOURCE=internal). Ableton drives elapsed directly otherwise.
// Auto-cues NEVER touch blackout — a latched blackout survives the timeline.
function tickInternalClock(state, dt) {
  if (state.clockSource !== "internal" || !state.playing) return;
  state.elapsed = +(state.elapsed + dt).toFixed(2);
  state.beat = (Math.floor(state.elapsed / (60 / state.bpm)) % 4) + 1;
  let index = -1;
  for (let i = 0; i < state.cues.length; i++) if (state.cues[i].time <= state.elapsed) index = i;
  if (index >= 0 && index !== state.cueIndex) {
    state.cueIndex = index;
    const scene = state.cues[index].scene;
    if (scene === "BLACKOUT") state.blackout = true; // safe direction only
    else state.scene = scene; // does NOT release an existing blackout
  }
}

// THE OUTPUT GATE. Given the current state, compute the ONLY values that may be
// sent to hardware. When blackout is engaged every output is forced safe here, so
// there is no code path that can drive light while blackout latches.
//   blaizeChannels: { <channel>: <value> } continuous params to assert
//   blaizePreset:   preset index to select, or null to leave as-is
//   master:         effective master level 0..100
//   projectorBlank: true => projector must show black
//   laserOn:        whether the laser output line may be energized (belt: also
//                   gated in hardware by the physical interlock)
function deriveOutputs(state) {
  const blackout = state.blackout;
  const master = blackout ? 0 : state.master / 100; // MASTER scales intensity 0..1
  const channels = {};
  channels[BLAIZE_BLACKOUT_CH] = blackout ? 1 : 0;
  channels[BLAIZE_MULTICOLOR_CH] = state.blaize.multicolor ? 1 : 0;
  channels[BLAIZE_CH.speed] = state.blaize.speed;
  channels[BLAIZE_CH.size] = state.blaize.size;
  // Brightness is scaled by MASTER, then forced to 0 under blackout.
  channels[BLAIZE_CH.brightness] = Math.round(state.blaize.brightness * master);
  channels[BLAIZE_CH.strobe] = blackout ? 0 : state.blaize.strobe;
  channels[BLAIZE_CH.shading] = state.blaize.shading;
  // Colour only picks a hue; brightness (above) is what blackout forces to 0.
  if (Number.isInteger(state.blaize.color)) channels[BLAIZE_COLOR_CH] = state.blaize.color;

  return {
    blaizeChannels: channels,
    blaizePreset: blackout ? null : state.blaize.preset,
    master: blackout ? 0 : state.master,
    projectorBlank: blackout,
    // The Kinect depth-FX layer is part of the projector output, so blackout
    // blanks it too. The sketch honors this over any camera input.
    depthfxBlank: blackout,
    // Laser output. `emit` is the ONLY thing that may energize a beam, and it is
    // false unless the software switch, hardware interlock, an armed operator, a
    // selected transport, and NO blackout all line up. `output` picks the wire.
    laser: (() => {
      const emit = !blackout && state.laser.enabled && state.laser.armed &&
        state.laser.output !== "none" &&
        (!state.laser.requireInterlock || state.laser.interlock);
      // fx only leaves the gate when emitting, and is scaled by MASTER too.
      return { emit, output: state.laser.output, fx: emit ? Math.round(state.laser.fx * master) : 0 };
    })()
  };
}

// --- Show files -----------------------------------------------------------
// A "show" is the per-gig editable data: song, tempo, the cue list, and the
// fixture patch. Saving/loading a show NEVER changes safety state (blackout,
// laser, master) — loading a show is a setup action, not a performance one.
function exportShow(state) {
  return {
    version: 1,
    song: state.song,
    bpm: state.bpm,
    cues: state.cues.map((c) => ({ time: c.time, scene: c.scene, note: c.note })),
    fixtures: state.fixtures.map((f) => ({ ...f }))
  };
}

function loadShow(state, show) {
  if (!show || typeof show !== "object") return false;
  if (show.song != null) state.song = String(show.song);
  if (show.bpm != null) state.bpm = clamp(Number(show.bpm) || state.bpm, 30, 300);
  if (Array.isArray(show.cues)) {
    state.cues = show.cues
      .map((c) => ({ time: Math.max(0, Number(c.time) || 0), scene: String(c.scene || "INTRO").toUpperCase(), note: String(c.note || "") }))
      .sort((a, b) => a.time - b.time);
  }
  if (Array.isArray(show.fixtures)) {
    state.fixtures = show.fixtures.map((f, i) => {
      const n = dmx.normalizeFixture(f, i);
      if (f && f.locked) n.locked = true;
      return n;
    });
  }
  state.cueIndex = 0;
  state.elapsed = 0;
  state.pending = null; // a scene staged under the old show must not launch into the new one
  // Deliberately untouched: blackout, laser, master, output selections.
  return true;
}

module.exports = {
  SCENES, PRESET_BY_SCENE, VISUAL_LIMITS, BLAIZE_CH, BLAIZE_MULTICOLOR_CH, BLAIZE_BLACKOUT_CH, BLAIZE_COLOR_CH,
  initialState, applyCommand, tickInternalClock, deriveOutputs, canRelease, clamp,
  beatBoundary, QUANTIZE_MODES,
  exportShow, loadShow
};
