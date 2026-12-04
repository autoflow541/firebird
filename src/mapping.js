// Projection-mapping editor. Load a photo shot from the projector's viewpoint,
// draw 4-corner surfaces over the real surfaces in it, assign a source, Save.
// Corners are stored NORMALISED (0..1) in order TL, TR, BL, BR — the projector
// scales them to its own resolution and corner-pins each source into the quad.
//
// Works two ways: inside Firebird (Electron, via window.showControl IPC) or from
// a phone (served over HTTP, token from the page URL).

const TOKEN = new URLSearchParams(location.search).get("t") || "";
const IPC = window.showControl && window.showControl.setMapping ? window.showControl : null;

const stage = document.querySelector("#stage");
const svg = document.querySelector("#svg");
const img = document.querySelector("#img");
const statusEl = document.querySelector("#status");
svg.setAttribute("viewBox", "0 0 1 1");
svg.setAttribute("preserveAspectRatio", "none");

let surfaces = [];
let selected = -1;
let drag = null; // { s, c }

function defaultSurface() {
  return {
    source: "solid", color: "#D4A017", opacity: 1, shape: "quad",
    blend: { l: 0, r: 0, t: 0, b: 0 },
    corners: [{ x: 0.35, y: 0.35 }, { x: 0.65, y: 0.35 }, { x: 0.35, y: 0.65 }, { x: 0.65, y: 0.65 }]
  };
}

function setStatus(t) { statusEl.textContent = t; }

// Outline points for the editor. Triangle uses its 3 corners; quad/circle use the
// 4-corner bounding quad in non-crossing order (TL,TR,BR,BL = indices 0,1,3,2).
function outlinePoints(s) {
  if ((s.shape || "quad") === "triangle") return [s.corners[0], s.corners[1], s.corners[2]];
  return [s.corners[0], s.corners[1], s.corners[3], s.corners[2]];
}

function render() {
  svg.innerHTML = surfaces.map((s, i) => {
    const shape = s.shape || "quad";
    const p = outlinePoints(s).map((c) => `${c.x},${c.y}`).join(" ");
    const stroke = i === selected ? "#D4A017" : "#7A5E00";
    const fill = s.source === "solid" ? s.color : "none";
    const fo = (0.35 * (s.opacity == null ? 1 : s.opacity)).toFixed(2);
    // Circle: draw the bounding quad (so corners stay draggable) plus an inscribed
    // ellipse hint for the actual lit shape. The projector clips exactly.
    let extra = "";
    if (shape === "circle") {
      const cx = (s.corners[0].x + s.corners[1].x + s.corners[2].x + s.corners[3].x) / 4;
      const cy = (s.corners[0].y + s.corners[1].y + s.corners[2].y + s.corners[3].y) / 4;
      const rx = (Math.abs(s.corners[1].x - s.corners[0].x) + Math.abs(s.corners[3].x - s.corners[2].x)) / 4;
      const ry = (Math.abs(s.corners[2].y - s.corners[0].y) + Math.abs(s.corners[3].y - s.corners[1].y)) / 4;
      extra = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" fill-opacity="${fo}" stroke="${stroke}" stroke-width="0.003" stroke-dasharray="0.012 0.008" style="pointer-events:none"></ellipse>`;
    }
    const polyFill = shape === "circle" ? "none" : fill;
    return `<polygon points="${p}" fill="${polyFill}" fill-opacity="${fo}" stroke="${stroke}" stroke-width="0.004" data-i="${i}" style="pointer-events:auto;cursor:pointer"></polygon>${extra}`;
  }).join("");
  // Handles for the selected surface only.
  [...stage.querySelectorAll(".handle")].forEach((h) => h.remove());
  if (surfaces[selected]) {
    surfaces[selected].corners.forEach((c, ci) => {
      const h = document.createElement("div");
      h.className = "handle";
      h.style.left = c.x * 100 + "%";
      h.style.top = c.y * 100 + "%";
      h.dataset.c = ci;
      stage.appendChild(h);
    });
  }
  const sel = surfaces[selected];
  document.querySelector("#source").value = sel ? sel.source : "solid";
  document.querySelector("#shape").value = sel ? (sel.shape || "quad") : "quad";
  document.querySelector("#color").value = sel ? sel.color : "#D4A017";
  document.querySelector("#opacity").value = Math.round((sel ? (sel.opacity == null ? 1 : sel.opacity) : 1) * 100);
  document.querySelector("#track").checked = !!(sel && sel.track);
  const bl = (sel && sel.blend) || {};
  document.querySelector("#blendL").value = Math.round((bl.l || 0) * 100);
  document.querySelector("#blendR").value = Math.round((bl.r || 0) * 100);
  document.querySelector("#blendT").value = Math.round((bl.t || 0) * 100);
  document.querySelector("#blendB").value = Math.round((bl.b || 0) * 100);
}

function pointToNorm(ev) {
  const r = img.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)),
    y: Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height))
  };
}

stage.addEventListener("pointerdown", (ev) => {
  const handle = ev.target.closest(".handle");
  if (handle) { drag = { s: selected, c: Number(handle.dataset.c) }; handle.setPointerCapture?.(ev.pointerId); return; }
  const poly = ev.target.closest("polygon");
  if (poly) { selected = Number(poly.dataset.i); render(); }
});
window.addEventListener("pointermove", (ev) => {
  if (!drag) return;
  surfaces[drag.s].corners[drag.c] = pointToNorm(ev);
  render();
});
window.addEventListener("pointerup", () => (drag = null));

document.querySelector("#photo").addEventListener("change", (ev) => {
  const file = ev.target.files[0];
  if (file) img.src = URL.createObjectURL(file);
});
document.querySelector("#add").onclick = () => { surfaces.push(defaultSurface()); selected = surfaces.length - 1; render(); };
document.querySelector("#del").onclick = () => { if (selected >= 0) { surfaces.splice(selected, 1); selected = surfaces.length - 1; render(); } };
document.querySelector("#source").onchange = (e) => { if (surfaces[selected]) { surfaces[selected].source = e.target.value; render(); } };
document.querySelector("#shape").onchange = (e) => {
  const s = surfaces[selected]; if (!s) return;
  const shape = e.target.value;
  if (shape === "triangle" && s.corners.length > 3) s.corners = s.corners.slice(0, 3);
  if (shape !== "triangle" && s.corners.length < 4) {
    // Re-add the 4th corner as a parallelogram: BR = TR + BL - TL.
    const [a, b, c] = s.corners;
    s.corners.push({ x: Math.max(0, Math.min(1, b.x + c.x - a.x)), y: Math.max(0, Math.min(1, b.y + c.y - a.y)) });
  }
  s.shape = shape;
  render();
};
const bindBlend = (key, id) => {
  document.querySelector(id).oninput = (e) => {
    const s = surfaces[selected]; if (!s) return;
    s.blend = s.blend || { l: 0, r: 0, t: 0, b: 0 };
    s.blend[key] = Number(e.target.value) / 100;
  };
};
bindBlend("l", "#blendL"); bindBlend("r", "#blendR"); bindBlend("t", "#blendT"); bindBlend("b", "#blendB");
document.querySelector("#color").oninput = (e) => { if (surfaces[selected]) { surfaces[selected].color = e.target.value; render(); } };
document.querySelector("#opacity").oninput = (e) => { if (surfaces[selected]) { surfaces[selected].opacity = Number(e.target.value) / 100; render(); } };
document.querySelector("#track").onchange = (e) => { if (surfaces[selected]) { surfaces[selected].track = e.target.checked; } };
document.querySelector("#dup").onclick = () => {
  if (!surfaces[selected]) return;
  const clone = JSON.parse(JSON.stringify(surfaces[selected]));
  clone.corners.forEach((c) => { c.x = Math.min(1, c.x + 0.05); c.y = Math.min(1, c.y + 0.05); });
  surfaces.push(clone); selected = surfaces.length - 1; render();
};
document.querySelector("#preview").onclick = (e) => { stage.classList.toggle("preview"); e.target.classList.toggle("on", stage.classList.contains("preview")); };
// Arrow keys nudge the whole selected surface for fine alignment.
window.addEventListener("keydown", (ev) => {
  if (selected < 0 || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(ev.key)) return;
  if (["INPUT", "SELECT"].includes(ev.target.tagName)) return;
  ev.preventDefault();
  const step = ev.shiftKey ? 0.02 : 0.002;
  const dx = (ev.key === "ArrowRight" ? step : 0) - (ev.key === "ArrowLeft" ? step : 0);
  const dy = (ev.key === "ArrowDown" ? step : 0) - (ev.key === "ArrowUp" ? step : 0);
  surfaces[selected].corners.forEach((c) => { c.x = Math.max(0, Math.min(1, c.x + dx)); c.y = Math.max(0, Math.min(1, c.y + dy)); });
  render();
});

document.querySelector("#save").onclick = async () => {
  const mapping = { surfaces };
  try {
    if (IPC) IPC.setMapping(mapping);
    else await fetch(`/mapping?t=${encodeURIComponent(TOKEN)}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Firebird-Token": TOKEN }, body: JSON.stringify(mapping)
    });
    setStatus(`Saved ${surfaces.length} surface(s) → projector`);
  } catch (e) { setStatus("Save failed: " + e.message); }
};

async function load() {
  try {
    let mapping;
    if (IPC) mapping = await IPC.getMapping();
    else mapping = await (await fetch(`/mapping?t=${encodeURIComponent(TOKEN)}`)).json();
    surfaces = mapping && Array.isArray(mapping.surfaces) ? mapping.surfaces : [];
    selected = surfaces.length ? 0 : -1;
    render();
  } catch { render(); }
}
load();
