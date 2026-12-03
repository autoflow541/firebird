// Tests for projector display selection + labeling. Pure Node.
// Run: node test/displays.test.js
const assert = require("assert");
const d = require("../src/displays");

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ok -", name); };

// Display-like fixtures (shaped like Electron screen.getAllDisplays() entries).
const disp = (id, w, h, x = 0) => ({ id, bounds: { x, y: 0, width: w, height: h } });
const laptop = disp(1, 1920, 1200);          // primary (operator console)
const projector = disp(2, 1280, 720, 1920);  // secondary (the projector)
const tv = disp(3, 3840, 2160, 3200);         // a third screen

console.log("Firebird displays tests\n");

test("auto: prefers the first non-primary screen (the projector)", () => {
  assert.strictEqual(d.chooseProjectorDisplay([laptop, projector], 1, null).id, 2);
});

test("auto: single screen falls back to the primary (projector not plugged in yet)", () => {
  assert.strictEqual(d.chooseProjectorDisplay([laptop], 1, null).id, 1);
});

test("honors the operator's preferred display when it is connected", () => {
  assert.strictEqual(d.chooseProjectorDisplay([laptop, projector, tv], 1, 3).id, 3);
});

test("SAFETY/UX: a preferred display that vanished falls back, never strands the window", () => {
  // Operator had picked display 3, then it was unplugged: fall back to the first secondary.
  assert.strictEqual(d.chooseProjectorDisplay([laptop, projector], 1, 3).id, 2);
  // Only the laptop remains: park on the primary rather than returning null.
  assert.strictEqual(d.chooseProjectorDisplay([laptop], 1, 3).id, 1);
});

test("no displays at all returns null (caller must guard)", () => {
  assert.strictEqual(d.chooseProjectorDisplay([], 1, null), null);
  assert.strictEqual(d.chooseProjectorDisplay(undefined, 1, 2), null);
});

test("ids compare by value, so string vs number never mismatches", () => {
  assert.strictEqual(d.chooseProjectorDisplay([laptop, projector], "1", "2").id, 2);
  assert.ok(d.isConnected([laptop, projector], "2"));
});

test("displayList labels each screen, marks primary and the live one", () => {
  const list = d.displayList([laptop, projector], 1, 2);
  assert.strictEqual(list.length, 2);
  assert.ok(list[0].label.includes("1920×1200") && list[0].label.includes("main screen"));
  assert.strictEqual(list[0].primary, true);
  assert.strictEqual(list[0].current, false);
  assert.ok(list[1].label.includes("1280×720") && !list[1].label.includes("main screen"));
  assert.strictEqual(list[1].primary, false);
  assert.strictEqual(list[1].current, true); // projector window is on display 2
});

test("isConnected reports whether the preferred display is present", () => {
  assert.strictEqual(d.isConnected([laptop, projector], 2), true);
  assert.strictEqual(d.isConnected([laptop], 2), false);
  assert.strictEqual(d.isConnected([laptop], null), false);
});

test("labels use the monitor's own name when the OS gives one (Electron Display.label)", () => {
  const named = Object.assign(disp(2, 1920, 1080, 1920), { label: "EPSON PJ" });
  const blank = Object.assign(disp(3, 1280, 720, 3840), { label: "  " });
  const list = d.displayList([laptop, named, blank], 1, null);
  assert.strictEqual(list[1].label, "Display 2 · EPSON PJ · 1920×1080");
  assert.strictEqual(list[2].label, "Display 3 · 1280×720");
});

console.log(`\n${passed} tests passed.`);
