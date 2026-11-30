// Tests for tap tempo. Pure Node.  Run: node test/tempo.test.js
const assert = require("assert");
const { makeTapper } = require("../src/tempo");

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ok -", name); };

console.log("Firebird tempo tests\n");

test("one tap gives nothing; steady taps give the tempo", () => {
  const t = makeTapper();
  assert.strictEqual(t.tap(0), null);
  assert.strictEqual(t.tap(500), 120);
  assert.strictEqual(t.tap(1000), 120);
  assert.strictEqual(t.tap(1500), 120);
});

test("a late tap does not drag the tempo (median, not mean)", () => {
  const t = makeTapper();
  [0, 500, 1000, 1900, 2400].forEach((ms) => t.tap(ms)); // gaps 500, 500, 900, 500
  assert.strictEqual(t.tap(2900), 120);                  // one fumble ignored
});

test("a pause starts a fresh count", () => {
  const t = makeTapper({ resetMs: 2000 });
  t.tap(0); t.tap(500);
  assert.strictEqual(t.tap(10000), null, "a tap after a long gap is a new first tap");
  assert.strictEqual(t.count, 1);
  assert.strictEqual(t.tap(10400), 150);
});

test("tempo is clamped to the engine range 30..300", () => {
  const slow = makeTapper(); slow.tap(0);
  assert.strictEqual(slow.tap(1900), 32);
  const fast = makeTapper(); fast.tap(0);
  assert.strictEqual(fast.tap(100), 300);               // 600 BPM clamps to 300
});

test("only the last few taps count, so the tempo can change mid-song", () => {
  const t = makeTapper({ maxTaps: 4 });
  [0, 600, 1200, 1800].forEach((ms) => t.tap(ms));      // 100 BPM
  [2300, 2800, 3300].forEach((ms) => t.tap(ms));        // now 120 BPM
  assert.strictEqual(t.tap(3800), 120);
});

test("reset clears the taps", () => {
  const t = makeTapper(); t.tap(0); t.tap(500); t.reset();
  assert.strictEqual(t.count, 0);
});

console.log(`\n${passed} tests passed.`);
