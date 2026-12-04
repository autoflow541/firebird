// Tests for MIDI decoding / footswitch press detection. Pure Node.
// Run: node test/midimap.test.js
const assert = require("assert");
const mm = require("../src/midimap");

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ok -", name); };

console.log("Firebird midimap tests\n");

test("decode: note on / off / velocity-0 note on", () => {
  assert.deepStrictEqual(mm.decode([0x90, 36, 100]), { type: "note", number: 36, value: 100, down: true });
  assert.strictEqual(mm.decode([0x90, 36, 0]).down, false, "note on with velocity 0 is a release");
  assert.strictEqual(mm.decode([0x80, 36, 64]).down, false);
});

test("decode: CC press at 64+, release below; Program Change is a press", () => {
  assert.strictEqual(mm.decode([0xb0, 64, 127]).down, true);
  assert.strictEqual(mm.decode([0xb0, 64, 63]).down, false);
  const pc = mm.decode([0xc0, 5]);                       // PC has only one data byte
  assert.deepStrictEqual(pc, { type: "pc", number: 5, value: 127, down: true });
});

test("decode ignores clock, active sensing and malformed input", () => {
  assert.strictEqual(mm.decode([0xf8]), null);
  assert.strictEqual(mm.decode([0xfe]), null);
  assert.strictEqual(mm.decode([]), null);
  assert.strictEqual(mm.decode(null), null);
});

test("FOOTSWITCH: a CC pedal (127 down, 0 up) fires ONCE per tap, not twice", () => {
  const d = mm.makePressDetector();
  assert.strictEqual(d.isPress(mm.decode([0xb0, 64, 127])), true);   // foot down
  assert.strictEqual(d.isPress(mm.decode([0xb0, 64, 0])), false);    // foot up
  assert.strictEqual(d.isPress(mm.decode([0xb0, 64, 127])), true);   // next tap
  assert.strictEqual(d.isPress(mm.decode([0xb0, 64, 0])), false);
});

test("a CC held above 64 (or a knob sweeping up there) is one press, not a stream", () => {
  const d = mm.makePressDetector();
  assert.strictEqual(d.isPress(mm.decode([0xb0, 7, 70])), true);
  assert.strictEqual(d.isPress(mm.decode([0xb0, 7, 90])), false);
  assert.strictEqual(d.isPress(mm.decode([0xb0, 7, 127])), false);
});

test("press detection is tracked per CC number", () => {
  const d = mm.makePressDetector();
  assert.strictEqual(d.isPress(mm.decode([0xb0, 64, 127])), true);
  assert.strictEqual(d.isPress(mm.decode([0xb0, 65, 127])), true, "a second pedal is independent");
});

test("notes and Program Changes report their own press and release", () => {
  const d = mm.makePressDetector();
  assert.strictEqual(d.isPress(mm.decode([0x90, 40, 90])), true);
  assert.strictEqual(d.isPress(mm.decode([0x90, 40, 0])), false);
  assert.strictEqual(d.isPress(mm.decode([0xc0, 2])), true);
  assert.strictEqual(d.isPress(mm.decode([0xc0, 2])), true, "PC has no release: each message is a press");
});

test("bindings: legacy {cc, number} still match; types never cross-match", () => {
  assert.ok(mm.matches({ cc: true, number: 64 }, mm.decode([0xb0, 64, 127])));
  assert.ok(mm.matches({ cc: false, number: 36 }, mm.decode([0x90, 36, 100])));
  assert.ok(mm.matches({ type: "pc", number: 3 }, mm.decode([0xc0, 3])));
  assert.ok(!mm.matches({ type: "cc", number: 3 }, mm.decode([0xc0, 3])), "CC 3 must not match PC 3");
  assert.ok(!mm.matches({ type: "note", number: 64 }, mm.decode([0xb0, 64, 127])), "Note 64 must not match CC 64");
  assert.ok(!mm.matches(null, mm.decode([0xc0, 3])));
  assert.ok(!mm.matches({ type: "bogus", number: 1 }, mm.decode([0xc0, 1])));
});

test("labels read naturally", () => {
  assert.strictEqual(mm.label({ type: "cc", number: 64 }), "CC 64");
  assert.strictEqual(mm.label({ type: "pc", number: 2 }), "PC 2");
  assert.strictEqual(mm.label({ cc: false, number: 36 }), "Note 36");
  assert.strictEqual(mm.label(undefined), "—");
});

console.log(`\n${passed} tests passed.`);
