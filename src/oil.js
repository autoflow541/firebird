// OIL LIGHTS workspace (operator window). A digital 1960s liquid light show.
//
// The looks are GPU generators in shaders.js (oilclassic, oillava, ...). They play
// on one reserved clip deck layer ("Oil lights", see clips.js applyOil), so the
// projector, mapped surfaces, MIDI pads and the phone remote all see them through
// the paths that already exist. This file only drives that layer through the shared
// deck (window.FirebirdDeck) and reads its state back from it, so the deck grid and
// this panel can never disagree.
//
// Safety: purely visual, under the blackout latch like every deck layer. The beat
// only "presses the dish" (geometry), never flashes brightness.

(function () {
  "use strict";
  const C = window.FirebirdClips;
  const $ = (sel) => document.querySelector(sel);

  // Swatches for the look buttons (the real colours of each look's three dyes).
  const SWATCH = {
    classic: ["#db1485", "#ff8c0d", "#1a29bf"],
    lava: ["#8c0505", "#ff5405", "#ffd12e"],
    ocean: ["#051a6b", "#0a9ea8", "#6beb8c"],
    psych: ["#ff3b6b", "#3bff9c", "#6b5bff"],
    wheel: ["#ff4d4d", "#ffd84d", "#4dd2ff"]
  };
  const FADERS = [
    ["oilSpeed", "speed", (v) => v.toFixed(2) + "×"],
    ["oilScale", "scale", (v) => v.toFixed(2) + "×"],
    ["oilHue", "hue", (v) => Math.round(v * 360) + "°"],
    ["oilAmount", "amount", (v) => Math.round(v * 100) + "%"],
    ["oilAudio", "audio", (v) => Math.round(v * 100) + "%"]
  ];

  let preview = null;
  let lastLook = "classic";
  let pending = null; // coalesce fader drags to one deck op per frame

  function deck() { return window.FirebirdDeck && window.FirebirdDeck.get(); }
  function send(o) {
    if (!window.FirebirdDeck) return false;
    const ok = window.FirebirdDeck.op(Object.assign({ op: "oil" }, o));
    if (!ok && !C.oilState(deck()).exists) {
      $("#oilNote").textContent = "The clip deck is full (8 layers), so there is no room for the oil layer. Remove a layer in CLIPS, then try again.";
    }
    return ok;
  }
  function sendSoon(o) {
    pending = Object.assign(pending || {}, o, { params: Object.assign({}, pending && pending.params, o.params) });
    requestAnimationFrame(() => { if (pending) { const p = pending; pending = null; send(p); } });
  }

  function buildLooks() {
    const box = $("#oilLooks");
    box.replaceChildren(...C.OIL_LOOKS.map((look) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "oil-look";
      b.dataset.oilLook = look.id;
      b.setAttribute("aria-pressed", "false");
      const sw = document.createElement("span");
      sw.className = "oil-swatch";
      sw.setAttribute("aria-hidden", "true");
      const c = SWATCH[look.id];
      sw.style.background = `radial-gradient(circle at 30% 35%, ${c[2]} 0 22%, transparent 23%), radial-gradient(circle at 68% 62%, ${c[1]} 0 28%, transparent 29%), ${c[0]}`;
      const name = document.createElement("b");
      name.textContent = look.name.toUpperCase();
      b.append(sw, name);
      b.onclick = () => { lastLook = look.id; send({ look: look.id }); };
      return b;
    }));
  }

  function render() {
    const d = deck();
    if (!d) return;
    const s = C.oilState(d);
    if (s.on) lastLook = s.look;
    const look = C.OIL_LOOKS.find((o) => o.id === s.look) || C.OIL_LOOKS[0];
    const st = $("#oilState");
    st.textContent = s.on ? "OIL ON · " + look.name.toUpperCase() : "OIL OFF";
    st.classList.toggle("online", s.on);
    const power = $("#oilPower");
    power.textContent = s.on ? "OIL OFF" : "OIL ON";
    power.setAttribute("aria-pressed", String(s.on));
    power.classList.toggle("on", s.on);
    document.querySelectorAll("[data-oil-look]").forEach((b) => b.setAttribute("aria-pressed", String(s.on && b.dataset.oilLook === s.look)));
    for (const [id, key, fmt] of FADERS) {
      const input = $("#" + id);
      if (document.activeElement !== input) input.value = s.params[key];
      input.nextElementSibling.textContent = fmt(Number(input.value));
    }
    const op = $("#oilOpacity");
    if (document.activeElement !== op) op.value = s.opacity;
    op.nextElementSibling.textContent = Math.round(Number(op.value) * 100) + "%";
    if (preview) preview.setDeck(d);
  }

  // The preview runs only while the OIL panel is on screen.
  function onView() {
    const panel = $('.tabpanel[data-tab="oil"]');
    const visible = !!(panel && panel.offsetParent !== null);
    if (visible && !preview && window.FirebirdCompositor) {
      preview = window.FirebirdCompositor.create($("#oilPreview"), { width: 640, height: 360 });
      if (preview) {
        preview.warm();
        const st = window.__lastState;
        if (st) { preview.setBlackout(st.blackout); preview.setMaster(st.master / 100); preview.setClock(st.bpm, st.beat); }
      }
    }
    if (!preview) return;
    if (visible) { preview.setDeck(deck()); preview.start(); } else preview.stop();
  }

  function wire() {
    buildLooks();
    $("#oilPower").onclick = () => {
      const s = C.oilState(deck());
      send(s.on ? { on: false } : { on: true, look: lastLook });
    };
    $("#oilProjector").onclick = () => window.showControl.openProjector("");
    for (const [id, key, fmt] of FADERS) {
      const input = $("#" + id);
      input.oninput = () => {
        input.nextElementSibling.textContent = fmt(Number(input.value));
        sendSoon({ params: { [key]: Number(input.value) } });
      };
    }
    const op = $("#oilOpacity");
    op.oninput = () => { op.nextElementSibling.textContent = Math.round(Number(op.value) * 100) + "%"; sendSoon({ opacity: Number(op.value) }); };
    window.FirebirdDeck.subscribe(render);
    window.showControl.onState((st) => { if (preview) { preview.setBlackout(st.blackout); preview.setMaster(st.master / 100); preview.setClock(st.bpm, st.beat); } });
    window.addEventListener("firebird:audio", (e) => preview && preview.setAudio(e.detail));
    document.querySelector("#tabstrip").addEventListener("click", () => setTimeout(onView, 0));
    window.addEventListener("firebird:path", () => setTimeout(onView, 0));
    render();
    onView();
  }

  window.FirebirdOil = { refreshView: onView };
  if (window.FirebirdDeck) wire();
  else window.addEventListener("firebird:deck-ready", wire, { once: true });
})();
