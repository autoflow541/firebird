// Firebird — HTTPS certificate for the LAN control server (main process only).
//
// Why HTTPS at all: a phone's browser only allows the MICROPHONE (and screen wake
// lock) on a secure page. The LAN link is http://<ip>, which is not secure, so the
// phone-light "LISTEN" mode would silently have no mic. Serving the same pages over
// HTTPS fixes that. The certificate is self-signed (there is no public name for a LAN
// IP), so the phone shows a one-time "not private" warning that you accept.
//
// The same token gate protects both ports; HTTPS adds no new way in.
//
// To avoid re-showing that warning at every venue, a saved certificate is reused
// whenever it already covers the current addresses. It is only regenerated (keeping the
// old addresses too) when a new address appears, or when it is about to expire.

const fs = require("fs");
const os = require("os");

const DAY = 86400000;
const MAX_HOSTS = 16;

// Every IPv4 address this machine has on a real network, plus loopback and localhost.
function localHosts(interfaces) {
  const out = ["localhost", "127.0.0.1"];
  for (const entries of Object.values(interfaces || os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family === "IPv4" && !item.internal && !out.includes(item.address)) out.push(item.address);
    }
  }
  return out;
}

const isIp = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h);

function readSaved(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (saved && typeof saved.key === "string" && typeof saved.cert === "string" && Array.isArray(saved.hosts) && Number.isFinite(saved.notAfter)) return saved;
  } catch {}
  return null;
}

// Returns { key, cert, hosts, notAfter, fresh }. `fresh` is true when a new
// certificate was generated (so the phone will warn again). Throws if generation fails;
// the caller falls back to plain HTTP.
async function ensureCert({ file, hosts, now = Date.now(), validDays = 365, renewDays = 30 }) {
  const wanted = (hosts && hosts.length ? hosts : localHosts()).filter(Boolean);
  const saved = file ? readSaved(file) : null;

  if (saved && saved.notAfter - now > renewDays * DAY && wanted.every((h) => saved.hosts.includes(h))) {
    return { key: saved.key, cert: saved.cert, hosts: saved.hosts, notAfter: saved.notAfter, fresh: false };
  }

  // Keep every address we have ever covered, so moving between known networks never
  // invalidates the certificate the phone already accepted.
  const all = [...new Set([...(saved ? saved.hosts : []), ...wanted])].slice(-MAX_HOSTS);
  const selfsigned = require("selfsigned"); // loaded lazily: only needed when generating
  const notAfter = now + validDays * DAY;
  const pems = await selfsigned.generate([{ name: "commonName", value: "Firebird" }], {
    keyType: "ec",
    curve: "P-256",
    algorithm: "sha256",
    notBeforeDate: new Date(now - DAY), // tolerate a phone whose clock is a little behind
    notAfterDate: new Date(notAfter),
    extensions: [
      { name: "basicConstraints", cA: false, critical: true },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true, critical: true },
      { name: "extKeyUsage", serverAuth: true },
      { name: "subjectAltName", altNames: all.map((h) => (isIp(h) ? { type: 7, ip: h } : { type: 2, value: h })) }
    ]
  });

  const result = { key: pems.private, cert: pems.cert, hosts: all, notAfter, fresh: true };
  if (file) {
    try { fs.writeFileSync(file, JSON.stringify(result, null, 2), { mode: 0o600 }); }
    catch (e) { console.warn("[tls] could not save certificate (will regenerate next launch):", e.message); }
  }
  return result;
}

module.exports = { ensureCert, localHosts };
