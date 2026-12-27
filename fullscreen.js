// Full screen: hide the browser's own bars.
//
// - Where the Fullscreen API works for a page (Android, desktop browsers),
//   the button toggles it.
// - iPhone browsers (all WebKit) only allow it for video, so there the button
//   explains the supported route instead: Add to Home Screen. With the web
//   app manifest, the app then opens with no browser bars at all.
// - Opened from the home screen already, the button isn't needed and hides.

const doc = document;
const root = doc.documentElement;

const fullscreenSupported = () =>
  Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled) &&
  Boolean(root.requestFullscreen || root.webkitRequestFullscreen);

const isFullscreen = () => Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);

const isStandalone = () =>
  window.matchMedia("(display-mode: fullscreen)").matches ||
  window.matchMedia("(display-mode: standalone)").matches ||
  navigator.standalone === true;

const isIOS = () =>
  /iP(hone|od|ad)/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // iPadOS reports a Mac

const TIP_IOS =
  "iPhone browsers can't make a web page full screen. Instead, add it to your " +
  "home screen: tap Share (in Chrome, it's in the ⋯ menu), then “Add to Home " +
  "Screen”. Opened from there, Bathymetry fills the whole screen.";
const TIP_OTHER =
  "This browser can't switch to full screen. Adding the app to your home " +
  "screen from the browser menu opens it without the browser bars.";

export function initFullscreen() {
  const button = doc.getElementById("fullscreen-btn");
  const tip = doc.getElementById("fullscreen-tip");
  const tipText = doc.getElementById("fullscreen-tip-text");

  if (isStandalone()) {
    button.hidden = true;
    return;
  }

  function sync() {
    const on = isFullscreen();
    button.setAttribute("aria-pressed", String(on));
    const label = on ? "Exit full screen" : "Full screen";
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  doc.addEventListener("fullscreenchange", sync);
  doc.addEventListener("webkitfullscreenchange", sync);

  function showTip(text) {
    tipText.textContent = text;
    tip.hidden = false;
  }
  const hideTip = () => {
    tip.hidden = true;
  };
  doc.getElementById("fullscreen-tip-close").addEventListener("click", hideTip);
  // Tapping anywhere else closes the tip.
  doc.addEventListener("pointerdown", (e) => {
    if (!tip.hidden && !tip.contains(e.target) && !button.contains(e.target)) hideTip();
  });

  button.addEventListener("click", async () => {
    if (!fullscreenSupported()) {
      if (tip.hidden) showTip(isIOS() ? TIP_IOS : TIP_OTHER);
      else hideTip();
      return;
    }
    try {
      if (isFullscreen()) {
        await (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      } else if (root.requestFullscreen) {
        await root.requestFullscreen({ navigationUI: "hide" });
      } else {
        root.webkitRequestFullscreen();
      }
    } catch {
      // Refused (e.g. a browser setting): fall back to the explanation.
      showTip(isIOS() ? TIP_IOS : TIP_OTHER);
    }
  });

  sync();
}
