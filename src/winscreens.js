// Firebird: ask Windows itself what screens are plugged in, and fix Duplicate mode.
//
// Electron only reports screens the desktop is extended onto. A projector that
// Windows is MIRRORING (Duplicate, the usual default when a projector is plugged
// in), or that is connected but switched off in "PC screen only", is invisible to
// screen.getAllDisplays(). So the console said "1 screen" with a working projector
// on the cable. This module asks the Windows display API (QueryDisplayConfig, the
// same CCD API the Win+P panel uses) which monitors are connected, what each is
// called, and which mode Windows is in. extend() calls SetDisplayConfig with
// SDC_TOPOLOGY_EXTEND, which is what picking Extend in Win+P does.
//
// Why PowerShell and not a native addon: it ships with every Windows 10/11, needs no
// build step or packaging of a .node file, and the C# below is compiled once per
// launch in a long-lived helper, so later queries take milliseconds.
//
// diagnose() is pure and unit-tested (test/winscreens.test.js). The helper runs
// only on Windows and only when the console asks (local operator, never remote).

"use strict";

// Windows DISPLAYCONFIG_TOPOLOGY_ID values.
const TOPOLOGY = { 1: "internal", 2: "clone", 4: "extend", 8: "external" };
// DISPLAYCONFIG_VIDEO_OUTPUT_TECHNOLOGY values worth naming to an operator.
const OUTPUT_TECH = { 0: "VGA", 4: "DVI", 5: "HDMI", 10: "DisplayPort", 11: "DisplayPort", 15: "Wireless", 16: "USB", 17: "USB" };

const CSHARP = String.raw`
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class FirebirdScreens {
  [StructLayout(LayoutKind.Sequential)] public struct LUID { public uint Low; public int High; }
  [StructLayout(LayoutKind.Sequential)] public struct SourceInfo { public LUID adapterId; public uint id; public uint modeInfoIdx; public uint statusFlags; }
  [StructLayout(LayoutKind.Sequential)] public struct Rational { public uint Numerator; public uint Denominator; }
  [StructLayout(LayoutKind.Sequential)] public struct TargetInfo {
    public LUID adapterId; public uint id; public uint modeInfoIdx; public uint outputTechnology; public uint rotation;
    public uint scaling; public Rational refreshRate; public uint scanLineOrdering; public int targetAvailable; public uint statusFlags; }
  [StructLayout(LayoutKind.Sequential)] public struct PathInfo { public SourceInfo sourceInfo; public TargetInfo targetInfo; public uint flags; }
  [StructLayout(LayoutKind.Sequential, Size = 64)] public struct ModeInfo { public uint infoType; public uint id; public LUID adapterId; }
  [StructLayout(LayoutKind.Sequential)] public struct Header { public uint type; public uint size; public LUID adapterId; public uint id; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct TargetName {
    public Header header; public uint flags; public uint outputTechnology; public ushort edidManufactureId; public ushort edidProductCodeId;
    public uint connectorInstance;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string monitorFriendlyDeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string monitorDevicePath; }

  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPath, out uint numMode);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint numPath, [Out] PathInfo[] paths, ref uint numMode, [Out] ModeInfo[] modes, IntPtr topology);
  [DllImport("user32.dll", EntryPoint = "QueryDisplayConfig")] static extern int QueryDisplayConfigTopology(uint flags, ref uint numPath, [Out] PathInfo[] paths, ref uint numMode, [Out] ModeInfo[] modes, out uint topology);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref TargetName request);
  [DllImport("user32.dll")] static extern int SetDisplayConfig(uint numPath, IntPtr paths, uint numMode, IntPtr modes, uint flags);

  const uint QDC_ALL_PATHS = 1, QDC_DATABASE_CURRENT = 4, PATH_ACTIVE = 1, GET_TARGET_NAME = 2;

  static string Esc(string s) {
    var b = new StringBuilder();
    foreach (char c in s ?? "") { if (c == '"' || c == '\\') b.Append('\\').Append(c); else if (c < 32) b.Append(' '); else b.Append(c); }
    return b.ToString();
  }

  public static string Query() {
    uint np, nm;
    int err = GetDisplayConfigBufferSizes(QDC_ALL_PATHS, out np, out nm);
    if (err != 0) return "{\"error\":\"GetDisplayConfigBufferSizes " + err + "\"}";
    var paths = new PathInfo[np]; var modes = new ModeInfo[nm];
    err = QueryDisplayConfig(QDC_ALL_PATHS, ref np, paths, ref nm, modes, IntPtr.Zero);
    if (err != 0) return "{\"error\":\"QueryDisplayConfig " + err + "\"}";

    // One entry per physical connected monitor (QDC_ALL_PATHS lists every source x target pair).
    var seen = new Dictionary<string, int>(); var order = new List<string>();
    var name = new Dictionary<string, string>(); var tech = new Dictionary<string, uint>(); var active = new Dictionary<string, bool>();
    for (int i = 0; i < np; i++) {
      var t = paths[i].targetInfo;
      if (t.targetAvailable == 0) continue;
      string key = t.adapterId.High + ":" + t.adapterId.Low + ":" + t.id;
      bool on = (paths[i].flags & PATH_ACTIVE) != 0;
      if (seen.ContainsKey(key)) { if (on) active[key] = true; continue; }
      seen[key] = 1; order.Add(key); active[key] = on; tech[key] = t.outputTechnology;
      var req = new TargetName();
      req.header.type = GET_TARGET_NAME; req.header.size = (uint)Marshal.SizeOf(typeof(TargetName));
      req.header.adapterId = t.adapterId; req.header.id = t.id;
      name[key] = DisplayConfigGetDeviceInfo(ref req) == 0 ? req.monitorFriendlyDeviceName : "";
    }

    uint topo = 0, cp, cm;
    if (GetDisplayConfigBufferSizes(QDC_DATABASE_CURRENT, out cp, out cm) == 0) {
      var p2 = new PathInfo[cp]; var m2 = new ModeInfo[cm];
      if (QueryDisplayConfigTopology(QDC_DATABASE_CURRENT, ref cp, p2, ref cm, m2, out topo) != 0) topo = 0;
    }

    var sb = new StringBuilder("{\"topology\":" + topo + ",\"targets\":[");
    for (int i = 0; i < order.Count; i++) {
      string k = order[i];
      if (i > 0) sb.Append(',');
      sb.Append("{\"name\":\"" + Esc(name[k]) + "\",\"tech\":" + tech[k] + ",\"active\":" + (active[k] ? "true" : "false") + "}");
    }
    return sb.Append("]}").ToString();
  }

  // flags: SDC_TOPOLOGY_EXTEND (0x4) with SDC_APPLY (0x80) to switch, or SDC_VALIDATE (0x40) to only check.
  public static int Topology(uint flags) { return SetDisplayConfig(0, IntPtr.Zero, 0, IntPtr.Zero, flags); }
}
`;

// The helper reads one command per line on stdin and answers one JSON line each.
const PS_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${CSHARP}
'@
[Console]::Out.WriteLine('{"ready":true}')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  try {
    switch ($line.Trim()) {
      'query'    { $out = [FirebirdScreens]::Query() }
      'extend'   { $out = '{"result":' + [FirebirdScreens]::Topology(0x84) + '}' }
      'validate' { $out = '{"result":' + [FirebirdScreens]::Topology(0x44) + '}' }
      default    { $out = '{"error":"unknown command"}' }
    }
  } catch { $out = '{"error":' + (ConvertTo-Json ([string]$_.Exception.Message)) + '}' }
  [Console]::Out.WriteLine($out)
}
`;

function encodeCommand(script) { return Buffer.from(script, "utf16le").toString("base64"); }

// What should the operator do? Pure: takes what Electron and Windows report.
//   screens: how many screens Electron reports (screen.getAllDisplays().length)
//   win:     { topology, targets:[{name, tech, active}] } from Windows, or null if unknown
// Returns { state, canExtend, names, topology }.
//   ok         two or more screens; nothing to fix
//   duplicate  Windows sees 2+ monitors but is mirroring them
//   one-only   Windows sees 2+ monitors but has one switched off (PC screen only / Second screen only)
//   not-seen   Windows itself sees one monitor: cable, port, power or input problem
//   unknown    could not ask Windows (not Windows, or the helper failed)
function diagnose({ screens, win }) {
  if (screens >= 2) return { state: "ok", canExtend: false, names: [], topology: null };
  if (!win || !Array.isArray(win.targets)) return { state: "unknown", canExtend: false, names: [], topology: null };
  const topology = TOPOLOGY[win.topology] || null;
  const names = win.targets.map((t, i) => {
    const label = (t && t.name && String(t.name).trim()) || `Screen ${i + 1}`;
    const port = OUTPUT_TECH[t && t.tech];
    return port ? `${label} (${port})` : label;
  });
  if (win.targets.length < 2) return { state: "not-seen", canExtend: false, names, topology };
  if (topology === "clone") return { state: "duplicate", canExtend: true, names, topology };
  return { state: "one-only", canExtend: true, names, topology };
}

// Long-lived PowerShell helper. Started on first use, compiled once, queued requests.
function makeWinScreens({ spawn = require("child_process").spawn, timeoutMs = 20000 } = {}) {
  let child = null, buf = "", ready = null, queue = [], busy = null;

  function start() {
    if (child) return ready;
    const proc = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodeCommand(PS_SCRIPT)], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    child = proc;
    let readyResolve, readyReject;
    ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej; });
    const fail = (err) => {
      const e = err instanceof Error ? err : new Error(String(err));
      readyReject(e);
      if (proc !== child) return; // an old, already-replaced helper exiting: ignore
      if (busy) { busy.reject(e); busy = null; }
      queue.splice(0).forEach((q) => q.reject(e));
      child = null; ready = null; buf = "";
    };
    proc.on("error", fail);
    proc.on("exit", (code) => fail(new Error("screen helper exited " + code)));
    proc.stderr.on("data", () => {});
    proc.stdout.on("data", (d) => {
      if (proc !== child) return;
      buf += d.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.ready) { readyResolve(); continue; }
        if (busy) { const b = busy; busy = null; clearTimeout(b.timer); b.resolve(msg); pump(); }
      }
    });
    return ready;
  }

  function pump() {
    if (busy || !queue.length || !child) return;
    busy = queue.shift();
    busy.timer = setTimeout(() => { const b = busy; busy = null; if (b) b.reject(new Error("screen helper timed out")); stop(); }, timeoutMs);
    child.stdin.write(busy.cmd + "\n");
  }

  function send(cmd) {
    return new Promise((resolve, reject) => {
      Promise.resolve(start()).then(() => { queue.push({ cmd, resolve, reject }); pump(); }, reject);
    });
  }

  function stop() {
    if (!child) return;
    const proc = child;
    child = null; ready = null; buf = "";
    const e = new Error("screen helper stopped");
    if (busy) { clearTimeout(busy.timer); busy.reject(e); busy = null; }
    queue.splice(0).forEach((q) => q.reject(e));
    try { proc.stdin.end(); proc.kill(); } catch { /* already gone */ }
  }

  return {
    query: () => send("query"),
    extend: () => send("extend"),
    validateExtend: () => send("validate"),
    stop
  };
}

module.exports = { diagnose, makeWinScreens, TOPOLOGY, OUTPUT_TECH, PS_SCRIPT, encodeCommand };
