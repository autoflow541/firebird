// Vendors the browser-side libraries the phone features need, so they work OFFLINE
// (no CDN) and over the LAN. Copies from node_modules into src/vendor/ (git-ignored,
// regenerated on `npm install` via postinstall, or `npm run vendor:phone`):
//   rba/     realtime-bpm-analyzer ES build + its AudioWorklet processor
//            (tempo from the phone's microphone; Apache-2.0)
//   qrcode/  qrcode-generator (the QR code in the console's phone panel; MIT)
// Non-fatal: if a package is missing the app still runs; that feature just hides.

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const copies = [
  { from: ["node_modules", "realtime-bpm-analyzer", "dist", "index.esm.js"], to: ["src", "vendor", "rba", "index.esm.js"] },
  { from: ["node_modules", "realtime-bpm-analyzer", "dist", "realtime-bpm-processor.js"], to: ["src", "vendor", "rba", "realtime-bpm-processor.js"] },
  { from: ["node_modules", "realtime-bpm-analyzer", "license.md"], to: ["src", "vendor", "rba", "LICENSE.md"] },
  { from: ["node_modules", "qrcode-generator", "dist", "qrcode.js"], to: ["src", "vendor", "qrcode", "qrcode.js"] }
];

let copied = 0;
for (const c of copies) {
  const src = path.join(root, ...c.from);
  const dest = path.join(root, ...c.to);
  if (!fs.existsSync(src)) { console.log("[vendor-phone] missing " + c.from.slice(1, 2) + " (not installed yet), skipping."); continue; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  copied++;
}
console.log("[vendor-phone] copied " + copied + " of " + copies.length + " files into src/vendor/.");
