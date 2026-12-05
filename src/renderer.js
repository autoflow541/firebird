const command = (action, value, extra = {}) => window.showControl.command({ action, value, ...extra });
let state;

const formatTime = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
};

function render(next) {
  state = next;
  window.state = next; // read by midi.js (flash toggle)
  document.querySelector("#sceneTitle").textContent = next.blackout ? "BLACKOUT" : next.scene;
  document.querySelector("#blackout").classList.toggle("active", next.blackout);
  document.querySelector("#play").textContent = next.playing ? "Ⅱ" : "▶";
  document.querySelector("#elapsed").textContent = formatTime(next.elapsed);
  document.querySelector("#bpm").value = next.bpm;
  document.querySelector("#master").value = next.master;
  document.querySelector("#blaizeStatus").textContent = next.blaize.connected ? "BLAIZE ONLINE" : "BLAIZE OFFLINE · START SKETCH";
  document.querySelector("#blaizeStatus").classList.toggle("online", next.blaize.connected);
  document.querySelector("#blaizeOffline").hidden = !!next.blaize.connected;
  document.querySelector("#abletonStatus").textContent = next.ableton.connected ? `ABLETON ONLINE · ${next.ableton.host}` : "WAITING FOR OSC";
  document.querySelector("#abletonStatus").classList.toggle("online", next.ableton.connected);
  document.querySelector("#abletonTop").textContent = next.ableton.connected ? "LIVE" : "WAITING";
  document.querySelector("#abletonTop").style.color = next.ableton.connected ? "var(--green)" : "var(--amber)";
  document.querySelector("#abletonClock").textContent = `${next.bpm} BPM · BEAT ${next.beat}`;
  const lk = next.ableton.link;
  document.querySelector("#abletonLink").textContent = lk && lk.enabled ? `${lk.peers} peer${lk.peers === 1 ? "" : "s"} · ${lk.bpm} BPM` : (lk && lk.error ? "not installed" : "off");
  document.querySelector("#abletonMessage").textContent = next.ableton.lastMessage;
  document.querySelector("#visualPreset").value = next.blaize.preset;
  document.querySelector("#visualPresetValue").textContent = String(next.blaize.preset).padStart(2, "0");
  document.querySelectorAll("[data-visual]").forEach((input) => {
    input.value = next.blaize[input.dataset.visual];
    input.nextElementSibling.textContent = `${input.value}%`;
  });
  document.querySelector("#multicolor").classList.toggle("active", next.blaize.multicolor);
  renderBlaizePads(next.blaize);
  const total = (next.cues[next.cues.length - 1] && next.cues[next.cues.length - 1].time) || 104;
  document.querySelector("#playhead").style.left = `${Math.min(100, next.elapsed / total * 100)}%`;
  document.querySelector("#showName").textContent = next.song;
  renderTimeline(next.cues, total);
  document.querySelectorAll("[data-scene]").forEach((button) => button.classList.toggle("active", button.dataset.scene === next.scene));
  // Free-running beat-in-bar: keeps counting with no transport, so you can see the
  // grid you are launching scenes against (it follows Ableton when connected).
  document.querySelectorAll("#beats i").forEach((beat, index) => beat.classList.toggle("on", index + 1 === (next.pulse || next.beat)));
  document.querySelectorAll(".cue").forEach((cue, index) => cue.classList.toggle("current", index === next.cueIndex));
  renderLaser(next.laser);
}

// --- Blaize: 32 big preset pads + the colour bank (tcp_notes.txt C0..C31, C32) ---
const BLAIZE_COLORS = [
  ["RED", "#ff3b3b"], ["YELLOW", "#ffd83b"], ["GREEN", "#3bdc6a"], ["CYAN", "#3be0ff"],
  ["BLUE", "#3b6bff"], ["MAGENTA", "#ff3be0"], ["WHITE", "#ffffff"], ["RANDOM", null]
];
function buildBlaizePads() {
  const pads = document.querySelector("#blaizePads");
  pads.replaceChildren(...Array.from({ length: 32 }, (_, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "blaize-pad";
    b.dataset.preset = String(i);
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", `Preset ${i}`);
    b.textContent = String(i).padStart(2, "0");
    b.onclick = () => window.showControl.command({ action: "visual", key: "preset", value: i });
    return b;
  }));
  const colors = document.querySelector("#blaizeColors");
  colors.replaceChildren(...BLAIZE_COLORS.map(([name, hex], i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "blaize-color";
    b.dataset.color = String(i);
    b.setAttribute("aria-pressed", "false");
    const sw = document.createElement("span");
    sw.className = "blaize-swatch" + (hex ? "" : " random");
    sw.setAttribute("aria-hidden", "true");
    if (hex) sw.style.background = hex;
    b.append(sw, document.createTextNode(name));
    b.onclick = () => window.showControl.command({ action: "visual", key: "color", value: i });
    return b;
  }));
}
function renderBlaizePads(blaize) {
  document.querySelectorAll(".blaize-pad").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.preset) === blaize.preset)));
  document.querySelectorAll(".blaize-color").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.color) === blaize.color)));
}
buildBlaizePads();

function renderLaser(laser) {
  if (!laser) return;
  // Most rigs have no laser: the LASER tab in the full console shows only when it is
  // enabled. The LASER path always shows the panel, with the reason it cannot arm.
  const tab = document.querySelector("#laserTab");
  if (tab) tab.hidden = !laser.enabled;
  const stateEl = document.querySelector("#laserState");
  const interlockOk = laser.interlock || !laser.requireInterlock;
  const armReady = laser.enabled && interlockOk && laser.output !== "none" && !state.blackout;
  // Live checklist of every gate the engine enforces (engine.js "laser" arm). It only
  // explains; the engine is still the one that refuses.
  const checks = [
    [laser.enabled, "Laser turned on in config (LASER_ENABLED)"],
    [interlockOk, laser.requireInterlock ? "Hardware interlock present" : "Laser key is the hardware guard"],
    [laser.output !== "none", "Output picked (DMX, ILDA or ShowNET)"],
    [!state.blackout, "Master blackout is off"],
    [true, "Armed from this computer (never the phone or MIDI)"]
  ];
  const list = document.querySelector("#laserChecklist");
  list.replaceChildren(...checks.map(([ok, text]) => {
    const li = document.createElement("li");
    li.className = ok ? "ok" : "no";
    const mark = document.createElement("span");
    mark.className = "laser-mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = ok ? "✓" : "✕";
    const label = document.createElement("span");
    label.textContent = text;
    const sr = document.createElement("span");
    sr.className = "sr-only";
    sr.textContent = ok ? " (ready)" : " (not ready)";
    li.append(mark, label, sr);
    return li;
  }));
  document.querySelector("#laserOffNote").hidden = laser.enabled;
  const fx = document.querySelector("#laserFx");
  fx.disabled = !laser.armed;
  if (document.activeElement !== fx) fx.value = laser.fx || 0;
  document.querySelector("#laserFxValue").textContent = `${fx.value}%`;
  if (!laser.enabled) {
    stateEl.textContent = "DISABLED";
    stateEl.className = "laser-state";
    document.querySelector("#laserArm").disabled = true;
    document.querySelector("#laserInterlock").textContent = "N/A";
    document.querySelector("#laserOutput").textContent = "OFF";
    return;
  }
  stateEl.textContent = laser.armed ? "ARMED" : "SAFE HOLD";
  stateEl.className = "laser-state" + (laser.armed ? " armed" : " ready");
  document.querySelector("#laserInterlock").textContent = !laser.requireInterlock ? "KEY (hardware)" : laser.interlock ? "PRESENT" : "ABSENT";
  document.querySelector("#laserOutput").textContent = laser.output.toUpperCase();
  const outSel = document.querySelector("#laserOutputSelect");
  if (outSel && outSel.value !== laser.output) outSel.value = laser.output;
  const arm = document.querySelector("#laserArm");
  arm.textContent = laser.armed ? "DISARM LASER" : "ARM LASER";
  arm.classList.toggle("armed", laser.armed);
  arm.disabled = !laser.armed && !armReady; // can always DISARM; can only ARM when ready
}

// Data-driven timeline + cue list, rebuilt only when the cues change (e.g. after
// loading a show). fmtClock -> MM:SS.
let cuesSig = "";
const fmtClock = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.round(s % 60)).padStart(2, "0")}`;
function renderTimeline(cues, total) {
  const sig = JSON.stringify(cues);
  if (sig === cuesSig) return;
  cuesSig = sig;
  document.querySelector("#ruler").innerHTML = [0, 0.25, 0.5, 0.75, 1].map((f) => `<span>${fmtClock(total * f)}</span>`).join("");
  document.querySelector("#timelineBlocks").innerHTML = cues.map((c, i) => {
    const nextT = cues[i + 1] ? cues[i + 1].time : total;
    const w = Math.max(0, (nextT - c.time) / total * 100);
    return w > 0.1 ? `<div class="block ${c.scene.toLowerCase()}" style="width:${w}%">${c.scene}</div>` : "";
  }).join("");
  document.querySelector("#cueList").innerHTML = cues.map((c) => `<div class="cue"><b>${fmtClock(c.time)}</b><small>${c.note || c.scene}</small></div>`).join("");
}

document.querySelector("#showSave").onclick = async () => { await window.showControl.saveShow(); };
document.querySelector("#showLoad").onclick = async () => { await window.showControl.loadShow(); };

document.querySelector("#scenes").addEventListener("click", (event) => {
  const button = event.target.closest("[data-scene]");
  if (button) command("scene", button.dataset.scene);
});
document.querySelector("#blackout").onclick = () => command("blackout", !state.blackout);
document.querySelector("#cueBack").onclick = () => command("stepCue", -1);
document.querySelector("#cueGo").onclick = () => command("stepCue", 1);
document.querySelector("#play").onclick = () => command("togglePlay");
// --- Projector connection -------------------------------------------------
const projectorSelect = document.querySelector("#projectorDisplay");
const projectorStatusEl = document.querySelector("#projectorStatus");
const projectorFullBtn = document.querySelector("#projectorFull");
const projectorCloseBtn = document.querySelector("#projectorClose");
const projectorOpenBtn = document.querySelector("#projector");
const projectorTestSelect = document.querySelector("#projectorTest");
const projectorHelp = document.querySelector("#projectorHelp");
const projectorHelpTitle = document.querySelector("#projectorHelpTitle");
const projectorHelpBody = document.querySelector("#projectorHelpBody");
const projectorHelpSteps = document.querySelector("#projectorHelpSteps");
const projectorHelpNote = document.querySelector("#projectorHelpNote");
const projectorExtendBtn = document.querySelector("#projectorExtend");
const projectorRescanBtn = document.querySelector("#projectorRescan");
projectorRescanBtn.onclick = () => {
  const sc = window.showControl;
  const p = sc.rescanScreens ? sc.rescanScreens() : sc.getProjectorStatus ? sc.getProjectorStatus() : null;
  if (p) p.then(renderProjectorStatus).catch(() => {});
};
document.querySelector("#projectorWinSettings").onclick = () => window.showControl.openDisplaySettings && window.showControl.openDisplaySettings();
projectorExtendBtn.onclick = async () => {
  if (!window.showControl.extendDesktop) return;
  projectorExtendBtn.disabled = true;
  projectorExtendBtn.textContent = "SWITCHING...";
  projectorHelpNote.textContent = "";
  let result = null;
  try { result = await window.showControl.extendDesktop(); } catch { result = null; }
  projectorExtendBtn.disabled = false;
  projectorExtendBtn.textContent = "SWITCH TO EXTEND";
  if (result && result.ok) {
    projectorHelpNote.textContent = "";
    projectorSelect.focus(); // the help panel hides once 2 screens exist, so keep focus somewhere useful
  } else {
    projectorHelpNote.textContent = "Windows did not switch. Use the step below instead.";
  }
};

// Plain-language help for "only one screen", based on what Windows itself reports.
// Monitor names come from the hardware, so they are only ever set as text.
const PROJECTOR_HELP = {
  duplicate: {
    status: "PROJECTOR IS MIRRORING · switch to Extend",
    title: "The projector is copying your main screen.",
    body: (names) => `Windows sees ${names} but is set to Duplicate. Switch to Extend to give the projector its own screen. Your screens will blink once.`,
    steps: ["If the button does not work, press Win + P and pick Extend."],
    extend: true
  },
  "one-only": {
    status: "PROJECTOR IS OFF IN WINDOWS · switch to Extend",
    title: "The projector is plugged in but Windows is only using one screen.",
    body: (names) => `Windows sees ${names} but only shows one of them. Switch to Extend to use both. Your screens will blink once.`,
    steps: ["If the button does not work, press Win + P and pick Extend."],
    extend: true
  },
  "not-seen": {
    status: "WINDOWS DOES NOT SEE A PROJECTOR",
    title: "Windows does not see the projector.",
    body: (names) => `Windows only sees ${names}. No signal is reaching the projector yet, so this is the cable, port or projector, not Firebird.`,
    steps: [
      "Plug into a port on the graphics card. On a PC with a graphics card, the HDMI port on the motherboard usually does nothing.",
      "Turn the projector on and set its input to the port you used (HDMI 1 or HDMI 2).",
      "Push the cable all the way in, or try another cable. Long or cheap HDMI cables often fail at 1080p.",
      "Using a USB-C adapter? The USB-C port must support video (look for a DisplayPort or Thunderbolt mark).",
      "Still nothing? Open display settings, press Detect, then press RESCAN here."
    ],
    extend: false
  },
  unknown: {
    status: "NO PROJECTOR SCREEN FOUND",
    title: "Only one screen found.",
    body: () => "The projector has to be its own screen, not a copy of this one.",
    steps: [],
    extend: false
  }
};
function unknownSteps(platform) {
  if (platform === "darwin") return ["Open System Settings, then Displays, and turn off mirroring.", "Turn the projector on and set its input to the port you used.", "Then press RESCAN here."];
  return ["Press Win + P and pick Extend. On Duplicate the projector only copies your main screen.", "Plug into a port on the graphics card, not the motherboard.", "Turn the projector on and set its input to the port you used (HDMI 1 or HDMI 2).", "Still nothing? Open display settings, press Detect, then press RESCAN here."];
}
function listNames(names) {
  if (!names || !names.length) return "one screen";
  if (names.length === 1) return names[0];
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}
// The projector is plugged in but Windows mirrors it: say so on every path, with the
// one-click fix, because otherwise the projector just shows the desktop.
const screenBanner = document.querySelector("#screenBanner");
const screenBannerText = document.querySelector("#screenBannerText");
const screenBannerExtend = document.querySelector("#screenBannerExtend");
screenBannerExtend.onclick = async () => {
  if (!window.showControl.extendDesktop) return;
  screenBannerExtend.disabled = true;
  screenBannerExtend.textContent = "SWITCHING...";
  let result = null;
  try { result = await window.showControl.extendDesktop(); } catch { result = null; }
  screenBannerExtend.disabled = false;
  screenBannerExtend.textContent = "SWITCH TO EXTEND";
  if (!result || !result.ok) screenBannerText.textContent = "Windows did not switch. Press Win + P and pick Extend.";
};
function renderScreenBanner(s, single) {
  const state = s.check && s.check.state;
  const show = single && (state === "duplicate" || state === "one-only");
  const wasHidden = screenBanner.hidden;
  screenBanner.hidden = !show;
  if (!show) return;
  screenBannerExtend.hidden = !s.check.canExtend;
  if (wasHidden) screenBannerText.textContent = state === "duplicate"
    ? "Your projector is copying this screen. Switch to Extend so Firebird can use it."
    : "Your projector is plugged in but switched off in Windows. Switch to Extend so Firebird can use it.";
}

function renderProjectorHelp(s, single) {
  projectorHelp.hidden = !single;
  if (!single) { projectorHelpNote.textContent = ""; return null; }
  const check = s.check && PROJECTOR_HELP[s.check.state] ? s.check : { state: "unknown", names: [] };
  const help = PROJECTOR_HELP[check.state];
  projectorHelpTitle.textContent = help.title;
  projectorHelpBody.textContent = help.body(listNames(check.names));
  projectorExtendBtn.hidden = !(help.extend && check.canExtend);
  const steps = check.state === "unknown" ? unknownSteps(s.platform) : help.steps;
  projectorHelpSteps.replaceChildren(...steps.map((t) => { const li = document.createElement("li"); li.textContent = t; return li; }));
  return help;
}

projectorOpenBtn.onclick = () => window.showControl.openProjector(projectorSelect.value);
projectorCloseBtn.onclick = () => window.showControl.closeProjector();
projectorFullBtn.onclick = () => window.showControl.toggleProjectorFullscreen();
projectorTestSelect.onchange = () => window.showControl.setProjectorTest(projectorTestSelect.value);
// Retarget a live projector the moment the operator picks a different screen
// ("" = Auto, which un-pins the saved screen).
projectorSelect.onchange = () => window.showControl.moveProjector(projectorSelect.value);

function renderProjectorStatus(s) {
  if (!s) return;
  // Rebuild the screen list, preserving the operator's "Auto" + chosen value.
  const want = s.displayId == null ? "" : String(s.displayId);
  projectorSelect.innerHTML = '<option value="">Auto (first extra screen)</option>' +
    s.displays.map((d) => `<option value="${d.id}">${d.label}${d.current ? " • LIVE" : ""}</option>`).join("");
  projectorSelect.value = want;
  projectorOpenBtn.textContent = s.open ? "RE-OPEN ↗" : "OPEN PROJECTOR ↗";
  projectorCloseBtn.hidden = !s.open;
  if (s.test != null && projectorTestSelect.value !== s.test) projectorTestSelect.value = s.test;
  projectorFullBtn.setAttribute("aria-pressed", String(!!s.fullscreen));
  projectorStatusEl.classList.remove("live", "warn");
  // One screen means the OS is not giving the projector its own screen (Duplicate mode,
  // wrong port, projector off). Say what to do instead of just "1 screen".
  const single = s.displays.length < 2;
  const help = renderProjectorHelp(s, single);
  renderScreenBanner(s, single);
  if (single) {
    projectorStatusEl.classList.add("warn");
    projectorStatusEl.textContent = s.open ? "ONLY 1 SCREEN · output is on your main screen" : help.status;
  } else if (!s.open) {
    projectorStatusEl.textContent = `PROJECTOR OFF · ${s.displays.length} screens`;
  } else if (s.displayId != null && !s.targetConnected) {
    projectorStatusEl.classList.add("warn");
    projectorStatusEl.textContent = "CHOSEN SCREEN UNPLUGGED · parked on nearest";
  } else {
    projectorStatusEl.classList.add("live");
    const live = s.displays.find((d) => d.current);
    projectorStatusEl.textContent = `LIVE · ${live ? live.label : "projector"}${s.fullscreen ? " · fullscreen" : " · windowed"}`;
  }
}
if (window.showControl.onProjectorStatus) window.showControl.onProjectorStatus(renderProjectorStatus);
if (window.showControl.getProjectorStatus) window.showControl.getProjectorStatus().then(renderProjectorStatus).catch(() => {});

document.querySelector("#mapEditor").onclick = () => window.showControl.openMapping();
document.querySelector("#arTrack").onclick = () => window.FirebirdAR && window.FirebirdAR.toggle();
document.querySelector("#arFilter").onclick = () => window.showControl.openArFilter();
document.querySelector("#tabstrip").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (!button) return;
  document.querySelectorAll("#tabstrip button").forEach((b) => b.classList.toggle("active", b === button));
  document.querySelectorAll(".tabpanel").forEach((p) => p.classList.toggle("active", p.dataset.tab === button.dataset.tab));
});

// FOH keyboard shortcuts: 1–5 = scenes (matches the tile numbers), ←/→ = cue
// back/next. (Space = engage blackout, handled above.) Ignored while typing.
const SCENE_KEYS = { "1": "INTRO", "2": "HEAVY", "3": "BREAKDOWN", "4": "AMBIENT", "5": "BLACKOUT" };
window.addEventListener("keydown", (event) => {
  if (["INPUT", "SELECT", "TEXTAREA"].includes(event.target.tagName) || event.metaKey || event.ctrlKey || event.altKey) return;
  if (SCENE_KEYS[event.key]) { event.preventDefault(); command("scene", SCENE_KEYS[event.key]); }
  else if (event.key === "ArrowLeft") { event.preventDefault(); command("stepCue", -1); }
  else if (event.key === "ArrowRight") { event.preventDefault(); command("stepCue", 1); }
});
document.querySelector("#bpm").onchange = (event) => command("bpm", event.target.value);
document.querySelector("#master").oninput = (event) => command("master", event.target.value);
document.querySelector("#visualPreset").oninput = (event) => window.showControl.command({ action: "visual", key: "preset", value: event.target.value });
document.querySelectorAll("[data-visual]").forEach((input) => input.oninput = (event) => window.showControl.command({ action: "visual", key: event.target.dataset.visual, value: event.target.value }));
document.querySelector("#multicolor").onclick = () => window.showControl.command({ action: "visual", key: "multicolor", value: !state.blaize.multicolor });
document.querySelector("#timeline").onclick = (event) => command("seek", event.offsetX / event.currentTarget.clientWidth * 104);
document.querySelector("#laserOutputSelect").addEventListener("change", (event) => {
  window.showControl.command({ action: "laser", key: "output", value: event.target.value });
});
document.querySelector("#laserArm").onclick = () => window.showControl.command({ action: "laser", key: "arm", value: !(state.laser && state.laser.armed) });
// Intensity only moves an ARMED beam; the engine ignores it otherwise.
document.querySelector("#laserFx").oninput = (event) => {
  document.querySelector("#laserFxValue").textContent = `${event.target.value}%`;
  window.showControl.command({ action: "laser", key: "fx", value: Number(event.target.value) });
};

// --- Streaming / OBS ---
function renderObs(s) {
  const el = document.querySelector("#obsState");
  el.textContent = !s.connected ? (s.error || "OBS OFFLINE") : s.streaming ? "● LIVE" : s.recording ? "● RECORDING" : "OBS ONLINE";
  el.className = "obs-state" + (s.streaming ? " live" : s.connected ? " ready" : "");
  const stream = document.querySelector("#obsStream");
  stream.textContent = s.streaming ? "■ STOP LIVE" : "● GO LIVE";
  stream.classList.toggle("active", s.streaming);
  const rec = document.querySelector("#obsRecord");
  rec.textContent = s.recording ? "■ STOP REC" : "● RECORD";
  rec.classList.toggle("active", s.recording);
  const tab = document.querySelector('#tabstrip [data-tab="stream"]');
  if (tab) tab.classList.toggle("live", s.streaming || s.recording);
}
document.querySelector("#obsConnect").onclick = () => window.showControl.obs({ op: "connect" });
document.querySelector("#obsStream").onclick = () => window.showControl.obs({ op: "toggleStream" });
document.querySelector("#obsRecord").onclick = () => window.showControl.obs({ op: "toggleRecord" });
document.querySelector("#capture").onclick = async () => {
  const file = await window.showControl.capture();
  const btn = document.querySelector("#capture");
  btn.textContent = file ? "SAVED ✓" : "CAPTURE FAILED";
  setTimeout(() => (btn.textContent = "CAPTURE PNG"), 1800);
};
window.showControl.onObsStatus(renderObs);
window.showControl.getObsStatus().then(renderObs);
window.showControl.getStreamUrl().then((url) => (document.querySelector("#streamUrl").textContent = url));
// TAP / THE ONE / launch timing live in perform.js so the console buttons, the
// Perform view, the keyboard and MIDI all share one implementation.
window.addEventListener("keydown", (event) => {
  // Spacebar is an ENGAGE-only panic: it can slam blackout on but never release
  // it. Releasing is a deliberate click on the blackout button. This prevents a
  // stray keypress from un-blacking a dark stage.
  if (event.code === "Space" && !["INPUT", "BUTTON"].includes(event.target.tagName)) {
    event.preventDefault();
    command("blackout", true);
  }
});
setInterval(() => document.querySelector("#clock").textContent = new Date().toLocaleTimeString("en-US", { hour12: false }), 1000);
window.showControl.onState(render);
window.showControl.getState().then(render);
