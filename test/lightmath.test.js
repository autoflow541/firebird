// Tests for the phone-light maths. Pure Node.  Run: node test/lightmath.test.js
const assert = require("assert");
const lm = require("../src/lightmath");

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ok -", name); };
const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b} (+-${eps})`);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

console.log("Firebird lightmath tests\n");

test("scene colours match the console palette; unknown scenes fall back to gold", () => {
  assert.deepStrictEqual(lm.sceneColor("INTRO"), [238, 54, 89]);
  assert.deepStrictEqual(lm.sceneColor("breakdown"), [133, 108, 255]);
  assert.deepStrictEqual(lm.sceneColor("nope"), [240, 195, 72]);
  assert.deepStrictEqual(lm.sceneColor(undefined), [240, 195, 72]);
});

test("SAFETY: blackout is pure black whatever the colour, master or pulse say", () => {
  assert.deepStrictEqual(lm.frameRGB({ color: [255, 255, 255], master: 100, gain: 1, blackout: true }), [0, 0, 0]);
});

test("master dims the phone; the pulse gain scales it; both clamp", () => {
  assert.deepStrictEqual(lm.frameRGB({ color: [200, 100, 50], master: 50, gain: 1 }), [100, 50, 25]);
  assert.deepStrictEqual(lm.frameRGB({ color: [200, 100, 50], master: 100, gain: 0.5 }), [100, 50, 25]);
  assert.deepStrictEqual(lm.frameRGB({ color: [200, 100, 50], master: 500, gain: 9 }), [200, 100, 50]);
  assert.deepStrictEqual(lm.frameRGB({ color: [200, 100, 50], master: 0, gain: 1 }), [0, 0, 0]);
  assert.deepStrictEqual(lm.frameRGB({ color: [200, 100, 50] }), [200, 100, 50], "defaults are full");
});

test("flashEvery caps the flash rate at 3 per second", () => {
  assert.strictEqual(lm.flashEvery(60), 1);
  assert.strictEqual(lm.flashEvery(128), 1);
  assert.strictEqual(lm.flashEvery(180), 1);
  assert.strictEqual(lm.flashEvery(181), 2);
  assert.strictEqual(lm.flashEvery(300), 2);
  assert.strictEqual(lm.flashEvery(361), 3);
  assert.strictEqual(lm.flashEvery(undefined), 1);
});

test("pulseGain: exactly 1 on the beat, easing down to (1 - depth), never outside", () => {
  for (const depth of [0, 0.35, 0.8]) {
    near(lm.pulseGain(depth, 0), 1, 1e-12);
    near(lm.pulseGain(depth, 50), 1 - depth, 1e-6);
    let prev = 1;
    for (let x = 0; x <= 3; x += 0.05) {
      const g = lm.pulseGain(depth, x);
      assert.ok(g <= prev + 1e-12 && g >= 1 - depth - 1e-9 && g <= 1, "gain out of order/range at " + x);
      prev = g;
    }
  }
  assert.strictEqual(lm.pulseGain(0, 0.7), 1, "steady mode never dims");
  assert.ok(lm.pulseGain(9, 5) >= 0.05, "an absurd depth is clamped so the screen never goes fully dark by pulse");
});

test("follower: Wi-Fi jitter of +-25 ms averages out to a tight grid", () => {
  const r = rng(5), P = 500, f = lm.makeBeatFollower();
  for (let i = 0; i < 24; i++) f.beat(1000 + i * P + (r() * 2 - 1) * 25, P, i % 4);
  // Read the follower's grid right on a true beat: how far is it?
  const trueBeat = 1000 + 24 * P;
  const since = f.beatsSince(trueBeat) * P;
  const err = Math.min(since, P - since);
  assert.ok(err < 12, `grid is ${err.toFixed(1)}ms off after 24 jittery beats`);
});

test("follower: a small phase shift (+60 ms) is absorbed gradually, not jumped", () => {
  const P = 500, f = lm.makeBeatFollower();
  for (let i = 0; i < 8; i++) f.beat(i * P, P, i % 4);
  f.beat(8 * P + 60, P, 0);
  // How far has the grid moved toward the late arrival? (beatsSince at the OLD beat time
  // is P minus that shift.) One beat should move it partway: 30% of 60 ms = 18 ms.
  const shift = P - f.beatsSince(9 * P) * P;
  assert.ok(shift > 5 && shift < 59, "should move partway toward +60ms, moved " + shift.toFixed(1));
  for (let i = 9; i < 16; i++) f.beat(i * P + 60, P, i % 4);
  const err = f.beatsSince(16 * P + 60) * P;
  assert.ok(Math.min(err, P - err) < 10, "converged to within 10ms, got " + err.toFixed(1));
});

test("follower: a big jump (tap / THE ONE re-phased the show) snaps at once", () => {
  const P = 500, f = lm.makeBeatFollower();
  for (let i = 0; i < 8; i++) f.beat(i * P, P, i % 4);
  f.beat(8 * P + 210, P, 0);                            // 0.42 of a beat late
  near(f.beatsSince(8 * P + 210), 0, 1e-9);
});

test("follower: a beat-in-bar jump (the show re-phased the BAR) snaps even with a small timing error", () => {
  const P = 500, f = lm.makeBeatFollower();
  for (let i = 0; i < 8; i++) f.beat(i * P, P, i % 4);   // next would be beat-in-bar 0
  f.beat(8 * P + 20, P, 2);                              // but the show says beat 2
  assert.strictEqual(lm.mod(f.beatNumber(8 * P + 20), 4), 2);
});

test("follower: beatsSince stays in [0,1) and is null before the first beat", () => {
  const f = lm.makeBeatFollower();
  assert.strictEqual(f.beatsSince(100), null);
  assert.strictEqual(lm.followerGain(f, 100, 0.8, 128), 1, "no beat heard yet: steady, not a pulse");
  f.beat(1000, 500, 0);
  for (let t = 1000; t < 4000; t += 37) { const s = f.beatsSince(t); assert.ok(s >= 0 && s < 1); }
});

test("SAFETY (property): at any tempo and depth, never more than 3 flashes in any one second", () => {
  for (const bpm of [40, 60, 100, 128, 150, 179, 180, 181, 240, 300, 360, 361, 540]) {
    for (const depth of [lm.DEPTH.soft, lm.DEPTH.full]) {
      const P = 60000 / bpm, f = lm.makeBeatFollower();
      f.beat(0, P, 0);
      // A "flash" = brightness jumping back up by more than half the depth in one 1 ms
      // step (that is what a beat looks like on screen: instant rise, slow fall).
      const flashes = [];
      let prev = lm.followerGain(f, 0, depth, bpm);
      for (let t = 1; t < 12000; t += 1) {
        const g = lm.followerGain(f, t, depth, bpm);
        if (g - prev > depth * 0.5) flashes.push(t);
        prev = g;
      }
      assert.ok(flashes.length > 5, `${bpm} BPM produced no pulse at all`);
      for (let i = 0; i + 3 < flashes.length; i++) {
        assert.ok(flashes[i + 3] - flashes[i] >= 999, `${bpm} BPM depth ${depth}: 4 flashes inside ${flashes[i + 3] - flashes[i]}ms`);
      }
    }
  }
});

test("every-other-beat flashing (above 180 BPM) stays on the bar's own beats", () => {
  const bpm = 240, P = 250, f = lm.makeBeatFollower();
  for (let i = 0; i < 12; i++) f.beat(i * P, P, i % 4);
  // beats 0 and 2 of the bar flash; beats 1 and 3 are in the dim between
  const flash = [0, 1, 2, 3].map((n) => lm.followerGain(f, (12 + n) * P + 1, 0.8, bpm));
  assert.ok(flash[0] > 0.97 && flash[2] > 0.97, "beats 0 and 2 should flash: " + flash.map((g) => g.toFixed(2)));
  assert.ok(flash[1] < 0.5 && flash[3] < 0.5, "beats 1 and 3 should be dim: " + flash.map((g) => g.toFixed(2)));
});

console.log(`\n${passed} tests passed.`);
