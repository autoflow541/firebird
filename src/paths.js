// PATHS: at every launch the operator picks tonight's workspace. BLAIZE is the
// default. A path shows one big, focused workspace; FULL CONSOLE shows every tool
// with the usual tabs. The hero (transport, master blackout) and the scene row are
// on every path, so blackout is never more than one key away (SPACE).
//
// The chooser is a real modal dialog: focus moves into it, Tab stays inside it,
// arrow keys move between cards, Enter picks, 1 to 5 pick directly, and Escape
// keeps the current (or default) path. The last choice is remembered per machine
// and gets focus next time, but the chooser still appears on launch.

(function () {
  "use strict";
  const $ = (sel) => document.querySelector(sel);

  const PATHS = {
    blaize: { name: "BLAIZE", panels: ["visuals"] },
    laser: { name: "LASER", panels: ["laser"] },
    oil: { name: "OIL LIGHTS", panels: ["oil"] },
    mapping: { name: "MAPPING", panels: ["projector", "clips"] },
    all: { name: "FULL CONSOLE", panels: null }
  };
  const DEFAULT = "blaize";
  const KEY = "firebird.path";

  let current = null;
  let returnFocus = null;

  function remembered() {
    try { const v = localStorage.getItem(KEY); return PATHS[v] ? v : DEFAULT; } catch { return DEFAULT; }
  }
  function remember(id) { try { localStorage.setItem(KEY, id); } catch { /* storage off: just do not remember */ } }

  function apply(id) {
    if (!PATHS[id]) id = DEFAULT;
    current = id;
    const path = PATHS[id];
    document.body.dataset.path = id;
    document.body.classList.toggle("path-mode", !!path.panels);
    $("#pathName").textContent = path.name;
    document.querySelectorAll(".tabpanel").forEach((p) => p.classList.toggle("path-show", !!path.panels && path.panels.includes(p.dataset.tab)));
    if (!path.panels) {
      // Full console: make sure exactly one tab is active, as before.
      if (!document.querySelector(".tabpanel.active")) document.querySelector('#tabstrip [data-tab="visuals"]').click();
    }
    remember(id);
    // Panels that render on the GPU start or stop with visibility.
    window.dispatchEvent(new CustomEvent("firebird:path", { detail: id }));
    if (window.FirebirdDeck) window.FirebirdDeck.refreshView();
  }

  const chooser = () => $("#pathChooser");
  const cards = () => Array.from(document.querySelectorAll(".path-card"));

  function open() {
    returnFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : $("#pathBtn");
    chooser().hidden = false;
    document.body.classList.add("choosing");
    const want = current || remembered();
    cards().forEach((c) => c.classList.toggle("current", c.dataset.path === want));
    (cards().find((c) => c.dataset.path === want) || cards()[0]).focus();
  }
  function close(id) {
    chooser().hidden = true;
    document.body.classList.remove("choosing");
    apply(id || current || remembered());
    const target = returnFocus && document.contains(returnFocus) && returnFocus.offsetParent !== null ? returnFocus : $("#pathBtn");
    target.focus();
  }

  function onKey(e) {
    if (chooser().hidden) return;
    const list = cards();
    const i = list.indexOf(document.activeElement);
    if (/^[1-5]$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); close(list[Number(e.key) - 1].dataset.path); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (["ArrowRight", "ArrowDown"].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); list[(i + 1 + list.length) % list.length].focus(); return; }
    if (["ArrowLeft", "ArrowUp"].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); list[(i - 1 + list.length) % list.length].focus(); return; }
    if (e.key === "Tab") { // keep focus inside the dialog
      e.preventDefault();
      list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length].focus();
      return;
    }
    // Space is the panic blackout everywhere; let it through (engage-only, safe).
    if (e.code === "Space") return;
    // Every other key (scene numbers, cue arrows, deck keys) waits until a path is picked.
    if (e.key !== "Enter") e.stopImmediatePropagation();
  }

  window.addEventListener("DOMContentLoaded", () => {
    cards().forEach((c) => { c.onclick = () => close(c.dataset.path); });
    $("#pathBtn").onclick = open;
    // Capture phase, so it runs before the console's own shortcuts.
    window.addEventListener("keydown", onKey, true);
    apply(remembered());
    open();
  });

  window.FirebirdPaths = { open, apply, get: () => current, PATHS, DEFAULT };
})();
