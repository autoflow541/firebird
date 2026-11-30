// Unit tests for the projection-mapping warp math. Pure Node.
// Run: node test/warp.test.js
const assert = require("assert");
const warp = require("../src/warp");

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("  ok -", name); };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} !~= ${b}`);

console.log("Firebird warp (projection mapping) tests\n");

test("identity: unit square maps to itself", () => {
  const sq = [[0, 0], [1, 0], [0, 1], [1, 1]];
  const h = warp.computeHomography(sq, sq);
  for (const [x, y] of sq) {
    const [px, py] = warp.applyHomography(h, x, y);
    near(px, x); near(py, y);
  }
});

test("corner-pin: source corners land exactly on destination quad", () => {
  const src = [[0, 0], [1920, 0], [0, 1080], [1920, 1080]];
  // An arbitrary skewed quad (like a banner seen at an angle).
  const dst = [[120, 60], [1700, 200], [300, 1000], [1500, 900]];
  const h = warp.computeHomography(src, dst);
  for (let i = 0; i < 4; i++) {
    const [px, py] = warp.applyHomography(h, src[i][0], src[i][1]);
    near(px, dst[i][0], 1e-3); near(py, dst[i][1], 1e-3);
  }
});

test("interior points stay inside a convex destination quad", () => {
  const src = [[0, 0], [100, 0], [0, 100], [100, 100]];
  const dst = [[0, 0], [200, 0], [0, 200], [200, 200]]; // uniform 2x scale
  const h = warp.computeHomography(src, dst);
  const [cx, cy] = warp.applyHomography(h, 50, 50);
  near(cx, 100); near(cy, 100); // centre maps to centre of the 2x quad
});

test("matrix3dFor returns a well-formed matrix3d string", () => {
  const s = warp.matrix3dFor(1920, 1080, [
    { x: 0, y: 0 }, { x: 1920, y: 0 }, { x: 0, y: 1080 }, { x: 1920, y: 1080 }
  ]);
  assert.ok(s.startsWith("matrix3d("), "not a matrix3d string");
  const nums = s.slice(9, -1).split(",").map(Number);
  assert.strictEqual(nums.length, 16, "matrix3d must have 16 entries");
  assert.ok(nums.every((n) => Number.isFinite(n)), "matrix3d has non-finite entries");
});

test("affineFor: triangle corners land exactly on the 3 destination points", () => {
  // local (0,0),(w,0),(0,h) -> d0,d1,d2; verify by re-applying the matrix math.
  const w = 1920, h = 1080;
  const dst = [{ x: 200, y: 120 }, { x: 1600, y: 300 }, { x: 400, y: 950 }];
  const s = warp.affineFor(w, h, dst);
  const [a, b, c, d, e, f] = s.slice(7, -1).split(",").map(Number);
  const map = (x, y) => [a * x + c * y + e, b * x + d * y + f];
  const corners = [[0, 0], [w, 0], [0, h]];
  corners.forEach(([x, y], i) => {
    const [px, py] = map(x, y);
    near(px, dst[i].x, 1e-6); near(py, dst[i].y, 1e-6);
  });
});

test("clipPathFor maps each shape to the right CSS clip", () => {
  assert.strictEqual(warp.clipPathFor("quad"), "none");
  assert.strictEqual(warp.clipPathFor("triangle"), "polygon(0 0, 100% 0, 0 100%)");
  assert.strictEqual(warp.clipPathFor("circle"), "ellipse(50% 50% at 50% 50%)");
  assert.strictEqual(warp.clipPathFor(undefined), "none");
});

test("blendMask: no feather => none; a left feather fades only the left edge", () => {
  assert.strictEqual(warp.blendMask({ l: 0, r: 0, t: 0, b: 0 }), "none");
  assert.strictEqual(warp.blendMask(null), "none");
  const m = warp.blendMask({ l: 0.2 });
  assert.ok(m.includes("to right"), "has a horizontal gradient");
  assert.ok(m.includes("#000 20%"), "left feather reaches full at 20%");
  assert.ok(m.includes("#000 100%"), "right edge stays opaque to 100%");
});

test("blendMask clamps feather to a sane 0..0.5", () => {
  const m = warp.blendMask({ l: 5, r: -3 });
  assert.ok(m.includes("#000 50%"), "oversized left feather clamps to 50%");
  assert.strictEqual(warp.clampFrac(5), 0.5);
  assert.strictEqual(warp.clampFrac(-1), 0);
});

console.log(`\n${passed} tests passed.`);
