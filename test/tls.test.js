// Tests for the LAN HTTPS certificate. Real key generation and a real TLS handshake.
// Run: node test/tls.test.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");
const { X509Certificate } = require("crypto");
const tls = require("../src/tls");

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "firebird-tls-"));
const file = (n) => path.join(tmp, n + ".json");
const sans = (cert) => new X509Certificate(cert).subjectAltName || "";

function get(port, opts) {
  return new Promise((resolve, reject) => {
    const req = https.get({ host: "127.0.0.1", port, path: "/", ...opts }, (res) => {
      let body = ""; res.on("data", (c) => (body += c)); res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
  });
}

test("generates a certificate that names every LAN IP and localhost", async () => {
  const r = await tls.ensureCert({ file: file("a"), hosts: ["localhost", "127.0.0.1", "192.168.1.50"] });
  assert.strictEqual(r.fresh, true);
  const s = sans(r.cert);
  assert.ok(s.includes("DNS:localhost"), s);
  assert.ok(s.includes("IP Address:127.0.0.1"), s);
  assert.ok(s.includes("IP Address:192.168.1.50"), s);
  assert.ok(r.cert.startsWith("-----BEGIN CERTIFICATE-----"));
  assert.strictEqual(new X509Certificate(r.cert).publicKey.asymmetricKeyType, "ec");
  assert.ok(fs.existsSync(file("a")), "certificate was not saved");
});

test("the second launch reuses the saved certificate (no new phone warning)", async () => {
  const hosts = ["localhost", "127.0.0.1", "192.168.1.50"];
  const a = await tls.ensureCert({ file: file("b"), hosts });
  const b = await tls.ensureCert({ file: file("b"), hosts });
  assert.strictEqual(b.fresh, false);
  assert.strictEqual(b.cert, a.cert);
});

test("a subset of the covered addresses reuses it: moving back to a known network is free", async () => {
  const a = await tls.ensureCert({ file: file("c"), hosts: ["localhost", "127.0.0.1", "192.168.1.50", "10.0.0.7"] });
  const b = await tls.ensureCert({ file: file("c"), hosts: ["localhost", "127.0.0.1", "10.0.0.7"] });
  assert.strictEqual(b.fresh, false);
  assert.strictEqual(b.cert, a.cert);
});

test("a NEW address regenerates, and keeps the old addresses so earlier networks still work", async () => {
  const a = await tls.ensureCert({ file: file("d"), hosts: ["localhost", "127.0.0.1", "192.168.1.50"] });
  const b = await tls.ensureCert({ file: file("d"), hosts: ["localhost", "127.0.0.1", "172.20.10.2"] });
  assert.strictEqual(b.fresh, true);
  assert.notStrictEqual(b.cert, a.cert);
  const s = sans(b.cert);
  assert.ok(s.includes("192.168.1.50") && s.includes("172.20.10.2"), s);
});

test("a certificate close to expiry is renewed", async () => {
  const hosts = ["localhost", "127.0.0.1"];
  const a = await tls.ensureCert({ file: file("e"), hosts, validDays: 365 });
  const later = Date.now() + 340 * 86400000; // 25 days left, inside the 30-day renewal window
  const b = await tls.ensureCert({ file: file("e"), hosts, now: later });
  assert.strictEqual(b.fresh, true);
  assert.notStrictEqual(b.cert, a.cert);
});

test("a corrupt or incomplete saved file is replaced, never thrown on", async () => {
  fs.writeFileSync(file("f"), "{ not json");
  const a = await tls.ensureCert({ file: file("f"), hosts: ["localhost", "127.0.0.1"] });
  assert.strictEqual(a.fresh, true);
  fs.writeFileSync(file("g"), JSON.stringify({ key: "x" }));
  const b = await tls.ensureCert({ file: file("g"), hosts: ["localhost", "127.0.0.1"] });
  assert.strictEqual(b.fresh, true);
});

test("localHosts always includes localhost + loopback and every real IPv4, skipping internal and IPv6", () => {
  const h = tls.localHosts({
    eth0: [{ family: "IPv4", address: "192.168.0.9", internal: false }, { family: "IPv6", address: "fe80::1", internal: false }],
    lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }],
    wifi: [{ family: "IPv4", address: "10.1.2.3", internal: false }]
  });
  assert.deepStrictEqual(h, ["localhost", "127.0.0.1", "192.168.0.9", "10.1.2.3"]);
});

test("REAL HANDSHAKE: an HTTPS server using it verifies against its own cert for the IP, and refuses an unrelated trust store", async () => {
  const r = await tls.ensureCert({ file: file("h"), hosts: ["localhost", "127.0.0.1", "192.168.1.50"] });
  const server = https.createServer({ key: r.key, cert: r.cert }, (req, res) => { res.writeHead(200); res.end("hello"); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  try {
    // Trusting exactly this cert, and checking the host name (127.0.0.1) against its SAN.
    const good = await get(port, { ca: [r.cert], rejectUnauthorized: true });
    assert.strictEqual(good.status, 200);
    assert.strictEqual(good.body, "hello");
    // Without trusting it, a normal client must reject it (that is the phone's warning).
    await assert.rejects(() => get(port, { rejectUnauthorized: true }), /self.signed|unable to verify|certificate/i);
  } finally { server.close(); }
});

(async () => {
  console.log("Firebird tls tests\n");
  for (const t of tests) {
    try { await t.fn(); passed++; console.log("  ok -", t.name); }
    catch (e) { console.error("  FAIL -", t.name, "\n", e && e.stack || e); process.exitCode = 1; break; }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!process.exitCode) console.log(`\n${passed} tests passed.`);
})();
