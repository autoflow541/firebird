// Firebird — lock a beat GRID to heard kicks (PURE: no DOM, no Web Audio).
//
// The BPM library (realtime-bpm-analyzer) gives us two things: the tempo, and a `kick`
// event for each kick drum it hears, stamped with the moment the attack reached the
// mic. What it does NOT give is "where is the beat grid right now?". To make a light
// flash ON the beat rather than merely at the right speed, this tracker fits a grid
// to the recent kicks: the circular mean of the kick times modulo the beat period.
// Newest kicks count most, so a tempo that drifts a little does not smear the grid.
// It also reports how well the kicks agree (0..1); near 0 means "no steady beat".
//
// Times are milliseconds on one monotonic clock (performance.now()).

(function (root) {
  "use strict";

  const TAU = Math.PI * 2;
  const mod = (x, m) => ((x % m) + m) % m;

  function makePhaseTracker(opts) {
    const o = opts || {};
    const decayMs = o.decayMs || 3500; // newest kicks count most
    const maxOnsets = o.maxOnsets || 64;
    const minOnsets = o.minOnsets || 4;
    let onsets = [];
    let period = 0;

    return {
      // Beat period in ms (60000 / bpm). Changing it keeps the kicks: they are just
      // re-read against the new grid.
      setPeriod(ms) { period = ms > 0 ? ms : 0; },
      get period() { return period; },

      // A kick at time `t` with strength `strength` (0..1).
      onset(t, strength) {
        onsets.push({ t, w: strength > 0 ? strength : 1 });
        if (onsets.length > maxOnsets) onsets.shift();
      },

      // Time of the most recent kick, or -Infinity. Lets the caller tell "locked on a
      // steady beat" from "the music stopped and the grid is just stale".
      get lastOnset() { return onsets.length ? onsets[onsets.length - 1].t : -Infinity; },

      // Where is the beat grid at time `now`? Returns null until there is a period
      // and enough kicks, else:
      //   phase01     0 just after a beat .. 1 just before the next
      //   nextBeat    time (ms) of the next beat after `now`
      //   confidence  0..1, how tightly the recent kicks agree on one grid
      read(now) {
        if (!period || onsets.length < minOnsets) return null;
        let sx = 0, sy = 0, sw = 0;
        for (const on of onsets) {
          const age = now - on.t;
          if (age < 0 || age > decayMs * 4) continue;
          const w = on.w * Math.exp(-age / decayMs);
          const ang = TAU * mod(on.t - now, period) / period;
          sx += w * Math.cos(ang);
          sy += w * Math.sin(ang);
          sw += w;
        }
        if (sw <= 0) return null;
        const confidence = Math.hypot(sx, sy) / sw;
        const theta = mod(Math.atan2(sy, sx), TAU);
        let untilNext = (theta / TAU) * period;

        // Drift correction. If the tempo is a little off, older kicks sit progressively
        // off the grid and the average above inherits that as a lag (about tempo-error
        // times average kick age). Fit each kick's offset from the grid against its age
        // and read the line at age 0: that is the phase NOW, with the drift removed.
        // Kicks far from the grid (other bass sounds) are left out of the fit.
        const firstBeat = now + untilNext;
        let S = 0, Sx = 0, Sy = 0, Sxx = 0, Sxy = 0, n = 0;
        for (const on of onsets) {
          const age = now - on.t;
          if (age < 0 || age > decayMs * 4) continue;
          const resid = on.t - (firstBeat + period * Math.round((on.t - firstBeat) / period)); // (-P/2, P/2]
          if (Math.abs(resid) > period * 0.25) continue;
          const w = on.w * Math.exp(-age / decayMs);
          S += w; Sx += w * age; Sy += w * resid; Sxx += w * age * age; Sxy += w * age * resid; n++;
        }
        if (n >= minOnsets) {
          const denom = S * Sxx - Sx * Sx;
          const c = denom > 1e-9 ? (Sy - ((S * Sxy - Sx * Sy) / denom) * Sx) / S : Sy / S; // offset at age 0
          if (Math.abs(c) <= period * 0.25) untilNext = mod(untilNext + c, period);
        }
        return { phase01: mod(1 - untilNext / period, 1), nextBeat: now + untilNext, confidence, period };
      },

      reset() { onsets = []; }
    };
  }

  const api = { makePhaseTracker, mod };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FirebirdBeatPhase = api;
})(typeof window !== "undefined" ? window : this);
