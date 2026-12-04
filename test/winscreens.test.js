// Tests for the Windows screen check: the pure diagnosis, and the helper's
// request/response plumbing with a fake PowerShell process. Pure Node.
// Run: node test/winscreens.test.js
const assert = require("assert");
const { EventEmitter } = require("events");
const ws = require("../src/winscreens");

let passed = 0;
const pending = [];
const test = (name, fn) => {
  const r = fn();
  if (r && r.then) pending.push(r.then(() => { passed++; console.log("  ok -", name); }));
  else { passed++; console.log("  ok -", name); }
};

const mon = (name, tech = 5, active = true) => ({ name, tech, active });

console.log("Firebird Windows screen tests\n");

test("two screens in Electron: nothing to fix, Windows not consulted", () => {
  assert.deepStrictEqual(ws.diagnose({ screens: 2, win: null }).state, "ok");
});

test("projector mirrored (Duplicate): offers Extend and names both monitors", () => {
  const d = ws.diagnose({ screens: 1, win: { topology: 2, targets: [mon("LC27G5xT", 4), mon("EPSON PJ", 5)] } });
  assert.strictEqual(d.state, "duplicate");
  assert.strictEqual(d.canExtend, true);
  assert.deepStrictEqual(d.names, ["LC27G5xT (DVI)", "EPSON PJ (HDMI)"]);
});

test("projector connected but switched off (PC screen only): offers Extend", () => {
  const d = ws.diagnose({ screens: 1, win: { topology: 1, targets: [mon("Laptop"), mon("BenQ", 5, false)] } });
  assert.strictEqual(d.state, "one-only");
  assert.strictEqual(d.canExtend, true);
});

test("Second screen only also counts as one-only", () => {
  assert.strictEqual(ws.diagnose({ screens: 1, win: { topology: 8, targets: [mon("A"), mon("B")] } }).state, "one-only");
});

test("Windows itself sees one monitor: cable/port/input problem, no Extend button", () => {
  const d = ws.diagnose({ screens: 1, win: { topology: 1, targets: [mon("LC27G5xT")] } });
  assert.strictEqual(d.state, "not-seen");
  assert.strictEqual(d.canExtend, false);
});

test("no answer from Windows (other OS or helper failed): unknown, no Extend button", () => {
  assert.strictEqual(ws.diagnose({ screens: 1, win: null }).state, "unknown");
  assert.strictEqual(ws.diagnose({ screens: 1, win: { error: "x" } }).state, "unknown");
});

test("unnamed monitors and unknown ports still get a readable label", () => {
  const d = ws.diagnose({ screens: 1, win: { topology: 2, targets: [{ name: "", tech: 99 }, { name: "  ", tech: 15 }] } });
  assert.deepStrictEqual(d.names, ["Screen 1", "Screen 2 (Wireless)"]);
});

test("encoded command is UTF-16LE base64, as powershell -EncodedCommand expects", () => {
  assert.strictEqual(Buffer.from(ws.encodeCommand("ab"), "base64").toString("utf16le"), "ab");
});

test("extend uses SDC_TOPOLOGY_EXTEND|SDC_APPLY and validate never applies", () => {
  assert.ok(ws.PS_SCRIPT.includes("'extend'   { $out = '{\"result\":' + [FirebirdScreens]::Topology(0x84)"));
  assert.ok(ws.PS_SCRIPT.includes("Topology(0x44)")); // SDC_VALIDATE (0x40) | EXTEND, no SDC_APPLY (0x80)
  assert.strictEqual(0x44 & 0x80, 0);
});

// A fake powershell.exe: echoes canned answers, one JSON line per command line.
function fakeSpawn(answers, opts = {}) {
  const calls = { spawned: 0, written: [] };
  const spawn = () => {
    calls.spawned++;
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => { calls.killed = true; };
    child.stdin = {
      end() {},
      write(line) {
        calls.written.push(line.trim());
        if (opts.silent) return;
        const a = answers[line.trim()];
        // Split the reply across two chunks to prove line buffering works.
        setTimeout(() => { const s = JSON.stringify(a) + "\r\n"; child.stdout.emit("data", Buffer.from(s.slice(0, 5))); child.stdout.emit("data", Buffer.from(s.slice(5))); }, 1);
      }
    };
    setTimeout(() => child.stdout.emit("data", Buffer.from('{"ready":true}\r\n')), 1);
    return child;
  };
  return { spawn, calls };
}

test("helper: queued commands get their own answers, one process for all", async () => {
  const { spawn, calls } = fakeSpawn({ query: { topology: 2, targets: [] }, extend: { result: 0 } });
  const h = ws.makeWinScreens({ spawn });
  const [a, b, c] = await Promise.all([h.query(), h.extend(), h.query()]);
  assert.strictEqual(a.topology, 2);
  assert.strictEqual(b.result, 0);
  assert.strictEqual(c.topology, 2);
  assert.strictEqual(calls.spawned, 1);
  assert.deepStrictEqual(calls.written, ["query", "extend", "query"]);
  h.stop();
});

test("helper: a hung PowerShell times out instead of blocking forever", async () => {
  const { spawn, calls } = fakeSpawn({}, { silent: true });
  const h = ws.makeWinScreens({ spawn, timeoutMs: 30 });
  await assert.rejects(h.query(), /timed out/);
  assert.ok(calls.killed);
});

test("helper: after a timeout, the old process exiting late does not kill the new one", async () => {
  const children = [];
  let n = 0;
  const spawn = () => {
    const idx = n++;
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
    child.stdin = { end() {}, write(line) {
      if (idx === 0) return; // first helper hangs
      setTimeout(() => child.stdout.emit("data", Buffer.from('{"topology":4,"targets":[]}\n')), 5);
    } };
    setTimeout(() => child.stdout.emit("data", Buffer.from('{"ready":true}\n')), 1);
    children.push(child);
    return child;
  };
  const h = ws.makeWinScreens({ spawn, timeoutMs: 20 });
  await assert.rejects(h.query(), /timed out/);
  const second = h.query();
  await new Promise((r) => setTimeout(r, 2));
  children[0].emit("exit", 1); // the killed first helper finally exits
  assert.strictEqual((await second).topology, 4);
  assert.strictEqual(children.length, 2);
  h.stop();
});

test("helper: spawn failure (no PowerShell) rejects cleanly", async () => {
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = { write() {}, end() {} }; child.kill = () => {};
    setTimeout(() => child.emit("error", new Error("ENOENT")), 1);
    return child;
  };
  await assert.rejects(ws.makeWinScreens({ spawn }).query(), /ENOENT/);
});

Promise.all(pending).then(() => console.log(`\n${passed} tests passed.`), (e) => { console.error(e); process.exit(1); });
