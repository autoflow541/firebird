// Firebird — tap tempo (PURE, no DOM/Electron). Shared by the TAP button, the T
// key, a footswitch and the Perform view, so they all behave the same.
//
// Uses the MEDIAN of the recent tap gaps, not the mean, so one late or early tap
// (a fumbled foot) does not drag the tempo. A pause longer than `resetMs` starts a
// fresh count. Returns a whole BPM clamped to 30..300 (the engine's range), or null
// while there is only one tap.

(function (root) {
  "use strict";

  function makeTapper(opts) {
    const o = opts || {};
    const resetMs = o.resetMs || 2000;
    const maxTaps = o.maxTaps || 6;
    let taps = [];

    function median(list) {
      const a = list.slice().sort((x, y) => x - y);
      const m = a.length >> 1;
      return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
    }

    return {
      // `now` in milliseconds (performance.now()).
      tap(now) {
        if (taps.length && now - taps[taps.length - 1] > resetMs) taps = [];
        taps.push(now);
        taps = taps.slice(-maxTaps);
        if (taps.length < 2) return null;
        const gaps = taps.slice(1).map((t, i) => t - taps[i]);
        const bpm = Math.round(60000 / median(gaps));
        return Math.max(30, Math.min(300, bpm));
      },
      reset() { taps = []; },
      get count() { return taps.length; }
    };
  }

  const api = { makeTapper };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FirebirdTempo = api;
})(typeof window !== "undefined" ? window : this);
