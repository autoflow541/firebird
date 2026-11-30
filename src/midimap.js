// Firebird — MIDI message decoding for live control (PURE, no Web MIDI).
//
// Why this exists: a footswitch sends a CC of 127 when you press and 0 when you let
// go. The old code fired a "trigger" on BOTH, so every tap of a pedal ran its action
// twice (next scene, then the scene after). Here a trigger fires on the PRESS only.
//
// Also adds Program Change, which is what many footswitches and pedalboards send.
//
// A "press" is: Note On with velocity > 0, a Program Change, or a CC that crosses up
// through 64. Note Off / Note On velocity 0 / a CC falling back below 64 is a release.

(function (root) {
  "use strict";

  // Decode raw MIDI bytes into { type: "note"|"cc"|"pc", number, value, down } or null.
  function decode(data) {
    if (!data || data.length < 2) return null;
    const type = data[0] & 0xf0;
    const d1 = data[1], d2 = data.length > 2 ? data[2] : 0;
    if (type === 0x90) return { type: "note", number: d1, value: d2, down: d2 > 0 };
    if (type === 0x80) return { type: "note", number: d1, value: 0, down: false };
    if (type === 0xb0) return { type: "cc", number: d1, value: d2, down: d2 >= 64 };
    if (type === 0xc0) return { type: "pc", number: d1, value: 127, down: true };
    return null;
  }

  // Bindings were once saved as { cc: boolean, number }. Accept both shapes.
  function normalizeBinding(b) {
    if (!b || typeof b !== "object" || !Number.isFinite(Number(b.number))) return null;
    const type = b.type || (b.cc ? "cc" : "note");
    if (!["note", "cc", "pc"].includes(type)) return null;
    return { type, number: Number(b.number) };
  }

  function matches(binding, ev) {
    const b = normalizeBinding(binding);
    return !!(b && ev && b.type === ev.type && b.number === ev.number);
  }

  function label(binding) {
    const b = normalizeBinding(binding);
    if (!b) return "—";
    return (b.type === "cc" ? "CC " : b.type === "pc" ? "PC " : "Note ") + b.number;
  }

  // Remembers each CC's last side of the threshold so a press is reported once.
  // Notes and Program Changes carry their own press/release in the message.
  function makePressDetector() {
    const last = new Map();
    return {
      // true exactly when `ev` is a new press.
      isPress(ev) {
        if (!ev) return false;
        if (ev.type !== "cc") return ev.down;
        const key = ev.number;
        const was = last.get(key) === true;
        last.set(key, ev.down);
        return ev.down && !was;
      }
    };
  }

  const api = { decode, normalizeBinding, matches, label, makePressDetector };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FirebirdMidiMap = api;
})(typeof window !== "undefined" ? window : this);
