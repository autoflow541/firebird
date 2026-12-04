// Firebird — projector display selection + labeling (PURE, no Electron).
//
// Electron's screen.getAllDisplays() returns display objects shaped like
// { id, bounds:{x,y,width,height}, workArea, scaleFactor, internal, ... }. These
// helpers take plain display-like objects so the selection logic can be unit-tested
// with fixtures (see test/displays.test.js) and reused by the operator UI.
//
// IMPORTANT: Electron display ids are NOT stable across reboots or re-plugging a
// projector. A persisted "preferred" id is therefore only a hint — if it is gone we
// fall back to the first secondary screen, then the primary. That is what makes the
// projector survive an HDMI drop/reconnect mid-show instead of stranding the window.

(function (root) {
  "use strict";

  function idEq(a, b) { return a != null && b != null && String(a) === String(b); }

  // Choose which display the projector output should live on.
  //   displays:    array of display-like { id, bounds }
  //   primaryId:   id of the OS primary display (the operator console lives there)
  //   preferredId: the operator's saved choice, or null/undefined for "auto"
  // Order: the preferred display if still connected; else the first non-primary
  // display (the usual "projector is the second screen"); else the primary (single
  // screen, or the projector is not plugged in yet). Returns a display object, or
  // null when there are no displays at all.
  function chooseProjectorDisplay(displays, primaryId, preferredId) {
    const list = Array.isArray(displays) ? displays.filter(Boolean) : [];
    if (!list.length) return null;
    if (preferredId != null) {
      const pref = list.find((d) => idEq(d.id, preferredId));
      if (pref) return pref;
    }
    const secondary = list.find((d) => !idEq(d.id, primaryId));
    return secondary || list[0];
  }

  // Build a UI-friendly list for the display picker. `currentId` is the display the
  // projector window is actually on right now, so the picker can mark which is live.
  function displayList(displays, primaryId, currentId) {
    const list = Array.isArray(displays) ? displays.filter(Boolean) : [];
    return list.map((d, i) => {
      const w = Math.round((d.bounds && d.bounds.width) || 0);
      const h = Math.round((d.bounds && d.bounds.height) || 0);
      const primary = idEq(d.id, primaryId);
      // Electron's Display.label is the monitor's own name from the OS ("EPSON PJ").
      const name = d.label && String(d.label).trim() ? ` · ${String(d.label).trim()}` : "";
      return {
        id: d.id,
        label: `Display ${i + 1}${name} · ${w}×${h}${primary ? " · main screen" : ""}`,
        width: w,
        height: h,
        primary,
        current: idEq(d.id, currentId)
      };
    });
  }

  // Is the operator's preferred display actually connected right now?
  function isConnected(displays, id) {
    if (id == null) return false;
    return (Array.isArray(displays) ? displays : []).some((d) => d && idEq(d.id, id));
  }

  const api = { chooseProjectorDisplay, displayList, isConnected };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FirebirdDisplays = api;
})(typeof window !== "undefined" ? window : this);
