// Firebird — phone light maths (PURE: no DOM, no network).
//
//   sceneColor / frameRGB   what colour the phone shows, dimmed by the show's master
//                           and forced fully black on blackout
//   flashEvery / pulseGain  the pulse on the beat, with the same 3-flashes-a-second
//                           ceiling the DMX lights use (WCAG 2.3.1 / photosensitivity)
//   makeBeatFollower        a small phase-locked loop that keeps the phone's beat in
//                           step with the show's beat events despite Wi-Fi jitter
//
// Times are milliseconds on one monotonic clock (performance.now()).

(function (root) {
  "use strict";

  const mod = (x, m) => ((x % m) + m) % m;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // Same palette as the console and Perform view, so the phone matches the screen.
  const SCENE_COLORS = {
    INTRO: [238, 54, 89],
    HEAVY: [240, 74, 49],
    BREAKDOWN: [133, 108, 255],
    AMBIENT: [78, 214, 204]
  };
  const FALLBACK = [240, 195, 72]; // Auto-Flow gold

  function sceneColor(scene) {
    return SCENE_COLORS[String(scene || "").toUpperCase()] || FALLBACK;
  }

  // Final RGB for one frame. Blackout is absolute: the show's master blackout means
  // dark on every screen, whatever the pulse says.
  //   color [r,g,b]   master 0..100   gain 0..1 (the beat pulse)   blackout bool
  function frameRGB({ color, master, gain, blackout }) {
    if (blackout) return [0, 0, 0];
    const m = clamp((master == null ? 100 : Number(master)) / 100, 0, 1);
    const g = clamp(gain == null ? 1 : Number(gain), 0, 1);
    const c = color || FALLBACK;
    return [Math.round(c[0] * m * g), Math.round(c[1] * m * g), Math.round(c[2] * m * g)];
  }

  // Photosensitivity: never more than 3 flashes per second. Above 180 BPM flash on
  // every 2nd (or 3rd...) beat instead. Same rule as FirebirdDMX.flashEvery.
  const MAX_FLASH_HZ = 3;
  function flashEvery(bpm) {
    return Math.max(1, Math.ceil((Number(bpm) || 120) / (MAX_FLASH_HZ * 60)));
  }

  // Pulse depth by mode. "steady" never pulses.
  const DEPTH = { steady: 0, soft: 0.35, full: 0.8 };

  // Brightness multiplier at `beatsSinceFlash` beats after the last flash beat:
  // exactly 1 at the flash, easing down to (1 - depth) in between.
  function pulseGain(depth, beatsSinceFlash) {
    const d = clamp(Number(depth) || 0, 0, 0.95);
    const x = Math.max(0, Number(beatsSinceFlash) || 0);
    return 1 - d * (1 - Math.exp(-5 * x));
  }

  // Keeps a local beat grid locked to a stream of beat arrivals (the show's pulse
  // events). Each arrival nudges the grid by `gain` of its error, so network jitter
  // averages out; an arrival far off the grid (a tap or THE ONE re-phased the show)
  // snaps it. `n` is the show's beat-in-bar (0..3) so every-other-beat flashing stays
  // on the bar's own beats.
  function makeBeatFollower(opts) {
    const o = opts || {};
    const gain = o.gain == null ? 0.3 : o.gain;
    const snapFrac = o.snapFrac == null ? 0.35 : o.snapFrac;
    let origin = null;
    let originN = 0;
    let period = 500;

    return {
      setPeriod(ms) { if (ms > 0) period = ms; },
      get period() { return period; },
      get locked() { return origin !== null; },

      // A beat arrived at time `t`. `ms` = current beat period, `n` = beat-in-bar 0..3.
      beat(t, ms, n) {
        if (ms > 0) period = ms;
        if (origin === null) { origin = t; originN = n || 0; return; }
        const d = mod(t - origin + period / 2, period) - period / 2; // signed error, (-P/2, P/2]
        const expectedN = originN + Math.round((t - origin) / period);
        const parityOff = n != null && mod(n - expectedN, 4) !== 0;
        if (Math.abs(d) > snapFrac * period || parityOff) { origin = t; originN = n || 0; }
        else origin += gain * d;
      },

      // Beats since the most recent beat (0 just after one .. <1), or null before the first.
      beatsSince(now) { return origin === null ? null : mod(now - origin, period) / period; },

      // Running beat number (mod 4 matches the show's beat-in-bar).
      beatNumber(now) { return origin === null ? 0 : originN + Math.floor((now - origin) / period); },

      reset() { origin = null; originN = 0; }
    };
  }

  // The pulse gain for the follower at `now`, honouring the flash-rate ceiling: with
  // every=2 only every 2nd beat flashes and the dim between spans both beats.
  function followerGain(follower, now, depth, bpm) {
    const since = follower.beatsSince(now);
    if (since == null) return 1;
    const every = flashEvery(bpm);
    const into = mod(follower.beatNumber(now), every) + since; // beats since the last FLASH beat
    return pulseGain(depth, into);
  }

  const api = { SCENE_COLORS, DEPTH, MAX_FLASH_HZ, sceneColor, frameRGB, flashEvery, pulseGain, makeBeatFollower, followerGain, mod };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FirebirdLightMath = api;
})(typeof window !== "undefined" ? window : this);
