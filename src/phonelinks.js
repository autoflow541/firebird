// Console side of the phone connection: a QR code and link for the phone light and the
// phone remote. Operator window only. The links (with the access token) come from the
// main process, which also says whether HTTPS is up.
//
// A phone's browser only allows the microphone on a secure page, so the light page's
// MY MIC mode needs the HTTPS link. When HTTPS is on, the link is HTTPS and the card
// warns about the one-time certificate prompt. When it is off, the card says the mic
// will not work, instead of letting someone find out on stage.

(function () {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const COPY = {
    light: "Open the camera on a phone on the same Wi-Fi and scan this. The phone becomes a light that follows the show and pulses on the beat.",
    remote: "Scan this on a phone on the same Wi-Fi to control scenes, blackout and transport."
  };
  let links = null;
  let which = "light";

  function qrSvg(text) {
    if (typeof window.qrcode !== "function") return "";
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch { return ""; }
  }

  function render() {
    const url = links && links[which];
    const qr = $("#phoneQr");
    const address = $("#remoteAddress");
    $("#phoneBlurb").textContent = COPY[which];
    document.querySelectorAll("[data-phone]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.phone === which)));
    if (!url) { qr.innerHTML = ""; address.textContent = "Starting…"; return; }
    address.textContent = url;
    qr.innerHTML = qrSvg(url);
    const svg = qr.querySelector("svg");
    if (svg) svg.setAttribute("aria-hidden", "true"); // the labelled wrapper carries the meaning
    qr.setAttribute("aria-label", "QR code for the " + (which === "light" ? "phone light" : "phone remote") + " link. The same link is written below.");
    $("#phoneSecure").textContent = links.secure
      ? "First time on a phone: it will warn that the connection is not private. That is expected for a link inside your own Wi-Fi. Tap Advanced, then continue."
      : "HTTPS is off, so the phone light cannot use the phone's mic. It still follows the show.";
  }

  function init() {
    if (!$("#phoneQr")) return;
    document.querySelectorAll("[data-phone]").forEach((b) => b.addEventListener("click", () => { which = b.dataset.phone; $("#phoneCopied").textContent = ""; render(); }));
    $("#phoneCopy").addEventListener("click", async () => {
      const url = links && links[which];
      if (!url) return;
      try { await navigator.clipboard.writeText(url); $("#phoneCopied").textContent = "Copied"; }
      catch { $("#phoneCopied").textContent = "Select the link above and copy it"; }
      setTimeout(() => { $("#phoneCopied").textContent = ""; }, 2500);
    });
    window.showControl.onPhoneLinks((l) => { links = l; render(); });
    window.showControl.getPhoneLinks().then((l) => { links = l; render(); }).catch(() => {});
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
