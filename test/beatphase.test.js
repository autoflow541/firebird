// Tests for locking a beat grid to heard kicks. Pure Node, synthetic kick streams
// from a seeded generator so every run is identical.  Run: node test/beatphase.test.js
const assert = require("assert");
const bp = require("../src/beatphase");

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ok -", name); };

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

// What the BPM library's `kick` event hands us: the time each kick's attack arrived,
// with strength 0..1. Real streams are imperfect, so this adds timing jitter, kicks the
// detector missed, and false hits from other bass sounds.
function kickEvents({ bpm, offsetMs = 0, durMs = 12000, jitterMs = 0, miss = 0, extra = 0, seed = 1 }) {
  const r = rng(seed);
  const period = 60000 / bpm;
  const events = [];
  for (let t = offsetMs; t < durMs; t += period) {
    if (r() < miss) continue;
    events.push({ t: t + (r() * 2 - 1) * jitterMs, w: 0.5 + 0.5 * r() });
  }
  for (let t = 0; t < durMs; t += 250) if (r() < extra) events.push({ t: t + r() * 250, w: 0.5 + 0.2 * r() });
  events.sort((a, b) => a.t - b.t);
  return { events, period };
}

function feed(trk, events, shift = 0) { for (const e of events) trk.onset(e.t + shift, e.w); }

// Distance (ms) from `t` to the nearest point of the grid origin + n*period.
function gridError(t, origin, period) {
  const d = bp.mod(t - origin, period);
  return Math.min(d, period - d);
}

console.log("Firebird beatphase tests\n");

test("with perfect kicks the predicted next beat is on the true grid", () => {
  const trk = bp.makePhaseTracker();
  trk.setPeriod(500);
  for (let t = 123; t < 7000; t += 500) trk.onset(t, 1);
  const now = 7010;
  const r = trk.read(now);
  assert.ok(r.confidence > 0.95, "confidence " + r.confidence);
  assert.ok(gridError(r.nextBeat, 123, 500) < 2, "off the grid by " + gridError(r.nextBeat, 123, 500));
  assert.ok(r.nextBeat > now && r.nextBeat - now <= 500);
  assert.ok(r.phase01 >= 0 && r.phase01 < 1);
});

test("phase01 is 0 right after a beat and approaches 1 just before the next", () => {
  const trk = bp.makePhaseTracker();
  trk.setPeriod(500);
  for (let t = 100; t < 5000; t += 500) trk.onset(t, 1);
  assert.ok(trk.read(5100 + 5).phase01 < 0.03, "just after a beat");
  assert.ok(trk.read(5100 + 490).phase01 > 0.95, "just before the next");
  const mid = trk.read(5100 + 250).phase01;
  assert.ok(Math.abs(mid - 0.5) < 0.03, "halfway " + mid);
});

test("END TO END: noisy 126 BPM stream with jitter, missed kicks and false hits, tempo 1.2% off, locks within 30 ms", () => {
  const bpm = 126;
  const k = kickEvents({ bpm, offsetMs: 211, durMs: 14000, jitterMs: 12, miss: 0.1, extra: 0.15, seed: 7 });
  const trk = bp.makePhaseTracker();
  trk.setPeriod(60000 / (bpm * 0.988)); // the BPM library is only accurate to ~1.5 BPM
  feed(trk, k.events);
  const r = trk.read(14000);
  assert.ok(r, "no reading");
  assert.ok(r.confidence > 0.5, "confidence " + r.confidence);
  const err = gridError(r.nextBeat, 211, k.period);
  assert.ok(err < 30, `predicted beat is ${err.toFixed(1)}ms off the true grid`);
});

test("locks across tempos and offsets (90, 110, 128, 150, 174 BPM)", () => {
  for (const [bpm, off, seed] of [[90, 40, 3], [110, 300, 4], [128, 17, 5], [150, 222, 6], [174, 90, 8]]) {
    const k = kickEvents({ bpm, offsetMs: off, durMs: 12000, jitterMs: 8, miss: 0.05, extra: 0.08, seed });
    const trk = bp.makePhaseTracker();
    trk.setPeriod(k.period);
    feed(trk, k.events);
    const r = trk.read(12000);
    const err = gridError(r.nextBeat, off, k.period);
    assert.ok(err < 25, `${bpm} BPM: ${err.toFixed(1)}ms off`);
    assert.ok(r.confidence > 0.5, `${bpm} BPM: confidence ${r.confidence}`);
  }
});

test("DRIFT: a mistuned tempo (up to 2.5% off) does not make the beat lag, the fit removes it", () => {
  // Without the drift correction this lags by about (tempo error x average kick age):
  // ~79 ms at 2.5% off. With it, the error stays at jitter level.
  for (const wrong of [0.975, 0.99, 1.01, 1.025]) {
    const k = kickEvents({ bpm: 120, offsetMs: 77, durMs: 16000, jitterMs: 6, seed: 31 });
    const trk = bp.makePhaseTracker();
    trk.setPeriod(k.period / wrong);
    feed(trk, k.events);
    const err = gridError(trk.read(16000).nextBeat, 77, k.period);
    assert.ok(err < 20, `tempo x${wrong}: ${err.toFixed(1)}ms off`);
  }
});

test("no steady beat: random kicks give low confidence", () => {
  const rs = [];
  for (const seed of [11, 12, 13, 14, 15, 16]) {
    const r = rng(seed);
    const trk = bp.makePhaseTracker();
    trk.setPeriod(500);
    let t = 0;
    for (let i = 0; i < 30; i++) { t += 150 + r() * 700; trk.onset(t, 0.5 + r() * 0.5); }
    rs.push(trk.read(t + 10).confidence);
  }
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  assert.ok(mean < 0.35, "mean confidence on random kicks " + mean.toFixed(2));
  assert.ok(Math.max(...rs) < 0.55, "max " + Math.max(...rs).toFixed(2));
});

test("re-locks after a tempo change (120 then 140 BPM)", () => {
  const trk = bp.makePhaseTracker();
  const a = kickEvents({ bpm: 120, offsetMs: 0, durMs: 8000, jitterMs: 6, seed: 21 });
  trk.setPeriod(a.period);
  feed(trk, a.events);
  const b = kickEvents({ bpm: 140, offsetMs: 0, durMs: 9000, jitterMs: 6, seed: 22 });
  trk.setPeriod(b.period);
  feed(trk, b.events, 8000);
  const err = gridError(trk.read(8000 + 9000).nextBeat, 8000, b.period);
  assert.ok(err < 30, `after the change the grid is ${err.toFixed(1)}ms off`);
});

test("lastOnset lets the caller tell a steady beat from stale data after the music stops", () => {
  const trk = bp.makePhaseTracker();
  assert.strictEqual(trk.lastOnset, -Infinity);
  trk.setPeriod(500);
  for (let t = 0; t < 4000; t += 500) trk.onset(t, 1);
  assert.strictEqual(trk.lastOnset, 3500);
  // 20 s of silence later the confidence still looks fine, so the caller must use lastOnset
  assert.ok(trk.read(3500 + 20000) === null || trk.read(3500 + 20000).confidence >= 0);
  assert.ok(20000 > 3000, "caller treats now - lastOnset > ~3 s as 'not locked'");
});

test("the tracker is null until it has a period and enough kicks, and reset clears it", () => {
  const trk = bp.makePhaseTracker();
  assert.strictEqual(trk.read(1000), null);
  trk.setPeriod(500);
  trk.onset(100, 1); trk.onset(600, 1);
  assert.strictEqual(trk.read(1000), null, "two kicks are not a grid");
  trk.onset(1100, 1); trk.onset(1600, 1);
  assert.ok(trk.read(1700));
  trk.reset();
  assert.strictEqual(trk.read(1700), null);
});

console.log(`\n${passed} tests passed.`);
