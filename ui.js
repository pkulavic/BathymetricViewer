// DOM side of the viewer: picker, info panel, compass, loading states, hint.
// Knows nothing about three.js; main.js drives it through the returned API.
import { PLACES, REGIONS } from "./places.js";
import { formatSigned } from "./units.js";
import { initFullscreen } from "./fullscreen.js";

const $ = (id) => document.getElementById(id);

const COMPASS_POINTS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const compassPoint = (degrees) => COMPASS_POINTS[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16];

const isTouchFirst = () => window.matchMedia("(pointer: coarse)").matches;
const isLargeScreen = () =>
  window.matchMedia("(min-width: 768px) and (min-height: 521px)").matches;

export function initUI({ onPlaceSelected, onHome, onNorthUp, onToggleDepths, exaggeration, sun, sea }) {
  const body = document.body;
  const selector = $("dataset-selector");
  const panel = $("panel");
  const panelToggle = $("panel-toggle");
  const needle = $("compass-needle");
  const hint = $("gesture-hint");

  // ---- place picker ----
  for (const region of REGIONS) {
    const group = document.createElement("optgroup");
    group.label = region;
    for (const place of PLACES.filter((p) => p.region === region)) {
      const option = document.createElement("option");
      option.value = place.id;
      option.textContent = place.title;
      group.appendChild(option);
    }
    selector.appendChild(group);
  }
  selector.addEventListener("change", () => {
    onPlaceSelected(selector.value);
    selector.blur(); // hand keyboard focus back to the map
  });

  // ---- info panel: tap to toggle, swipe up/down on the header ----
  function setExpanded(expanded) {
    panel.classList.toggle("expanded", expanded);
    panelToggle.setAttribute("aria-expanded", String(expanded));
  }
  setExpanded(isLargeScreen());

  let swipeStartY = null;
  let swipeHandled = false;
  panelToggle.addEventListener("pointerdown", (e) => {
    swipeStartY = e.clientY;
    swipeHandled = false;
  });
  panelToggle.addEventListener("pointerup", (e) => {
    if (swipeStartY === null) return;
    const dy = e.clientY - swipeStartY;
    swipeStartY = null;
    if (Math.abs(dy) > 30) {
      // In landscape the panel hangs from the top, but up-to-open still reads
      // naturally enough; keep one rule rather than two.
      setExpanded(dy < 0);
      swipeHandled = true;
    }
  });
  panelToggle.addEventListener("click", () => {
    if (swipeHandled) {
      swipeHandled = false;
      return;
    }
    setExpanded(!panel.classList.contains("expanded"));
  });

  // ---- tools: one slider, one tool at a time ----
  // Each tool maps its value to the slider's 0..1000 and back. More tools
  // (sun, colormap) slot in as extra tabs.
  const SLIDER_MAX = 1000;
  const tools = [
    {
      id: "relief",
      label: "Relief",
      title: "Vertical exaggeration",
      // Log scale, 1x..20x: most of the interesting range is at the low end.
      min: 1,
      max: 20,
      toSlider(v) {
        return Math.round((Math.log(v / this.min) / Math.log(this.max / this.min)) * SLIDER_MAX);
      },
      fromSlider(p) {
        return this.min * Math.pow(this.max / this.min, p / SLIDER_MAX);
      },
      format: (v) => `${v < 9.95 ? v.toFixed(1) : Math.round(v)}×`,
      value: exaggeration.initial,
      onChange: exaggeration.onChange,
    },
    {
      id: "sun",
      label: "Sun",
      title: "Sun direction (where the light comes from)",
      toSlider: (v) => Math.round((v / 360) * SLIDER_MAX),
      fromSlider: (p) => (p / SLIDER_MAX) * 360,
      format: compassPoint,
      value: sun.initial,
      onChange: sun.onChange,
    },
    {
      id: "sea",
      label: "Sea",
      title: "Sea level relative to today (last ice age: about −120 m)",
      // -150 m (past the last ice age) to +80 m (about what melting all land
      // ice would add). Snaps to whole meters.
      min: -150,
      max: 80,
      toSlider(v) {
        return Math.round(((v - this.min) / (this.max - this.min)) * SLIDER_MAX);
      },
      fromSlider(p) {
        return Math.round(this.min + (p / SLIDER_MAX) * (this.max - this.min));
      },
      // Shown in the chosen units (the slider itself steps in whole meters).
      format: (v) => (v === 0 ? "today" : formatSigned(v)),
      value: sea.initial,
      onChange: sea.onChange,
    },
  ];

  const tabs = $("tool-tabs");
  const range = $("tool-range");
  const output = $("tool-value");
  let activeTool = tools[0];

  for (const tool of tools) {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.id = `tool-${tool.id}`;
    tab.textContent = tool.label;
    tab.title = tool.title;
    tab.addEventListener("click", () => selectTool(tool));
    tool.tab = tab;
    tabs.appendChild(tab);
  }

  function selectTool(tool) {
    activeTool = tool;
    for (const t of tools) t.tab.setAttribute("aria-selected", String(t === tool));
    range.setAttribute("aria-label", tool.title);
    range.value = tool.toSlider(tool.value);
    output.textContent = tool.format(tool.value);
  }

  range.addEventListener("input", () => {
    const tool = activeTool;
    tool.value = tool.fromSlider(Number(range.value));
    output.textContent = tool.format(tool.value);
    tool.onChange(tool.value);
  });
  selectTool(tools[0]);

  initFullscreen();

  // ---- map buttons ----
  $("home-btn").addEventListener("click", onHome);
  const depthBtn = $("depth-btn");
  depthBtn.addEventListener("click", () => onToggleDepths(depthBtn.getAttribute("aria-pressed") !== "true"));
  function setDepthsPressed(on) {
    depthBtn.setAttribute("aria-pressed", String(on));
    const label = on ? "Hide depths" : "Show depths";
    depthBtn.setAttribute("aria-label", label);
    depthBtn.title = label;
  }
  $("reload-btn").addEventListener("click", () => location.reload());
  $("compass-btn").addEventListener("click", onNorthUp);

  let lastNeedleDeg = null;
  function setCompass(azimuthRad) {
    // The needle points at north on screen. Rounded so we only touch the DOM
    // when it visibly moves, not every frame.
    const deg = Math.round((azimuthRad * 180) / Math.PI);
    if (deg === lastNeedleDeg) return;
    lastNeedleDeg = deg;
    needle.style.transform = `rotate(${deg}deg)`;
  }

  // ---- immersive mode: hide all chrome ----
  function toggleChrome() {
    body.classList.toggle("immersive");
  }

  // ---- loading states ----
  function setPlace(place) {
    selector.value = place.id;
    $("place-title").textContent = place.title;
    $("place-source").textContent = place.credit.short;
    const attribution = $("attribution");
    attribution.textContent = `${place.credit.full} `;
    const link = document.createElement("a");
    link.href = place.credit.url;
    link.textContent = place.credit.url.replace(/^https:\/\//, "");
    attribution.appendChild(link);
    $("place-blurb").textContent = place.blurb;
    document.title = `${place.title} · Bathymetric Viewer`;
  }
  function setLoading(message) {
    body.dataset.state = "loading";
    $("loading").textContent = message;
  }
  function setError(message) {
    body.dataset.state = "error";
    $("loading").textContent = message;
  }
  function setReady() {
    body.dataset.state = "ready";
    maybeShowHint();
  }

  // ---- first-visit gesture hint (touch only) ----
  const HINT_KEY = "bathy.hintSeen";
  let hintTimer = null;
  function maybeShowHint() {
    if (!isTouchFirst()) return;
    try {
      if (localStorage.getItem(HINT_KEY)) return;
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      // Private mode or storage disabled: show it, just don't remember.
    }
    hint.hidden = false;
    hintTimer = setTimeout(dismissHint, 6000);
  }
  function dismissHint() {
    if (hint.hidden) return;
    clearTimeout(hintTimer);
    hint.classList.add("fading");
    setTimeout(() => {
      hint.hidden = true;
      hint.classList.remove("fading");
    }, 400);
  }

  // Set a tool's value from code (e.g. a place's default exaggeration),
  // updating the slider if that tool is showing.
  function setToolValue(id, value) {
    const tool = tools.find((t) => t.id === id);
    tool.value = value;
    if (tool === activeTool) {
      range.value = tool.toSlider(value);
      output.textContent = tool.format(value);
    }
  }

  // Show or hide a tool's tab (the Sea tool makes no sense inland). If the
  // hidden tool was showing, fall back to the first tool.
  function setToolAvailable(id, available) {
    const tool = tools.find((t) => t.id === id);
    tool.tab.hidden = !available;
    if (!available && tool === activeTool) selectTool(tools[0]);
  }

  // Re-render a tool's value label (e.g. after the units change).
  function refreshTool(id) {
    const tool = tools.find((t) => t.id === id);
    if (tool === activeTool) output.textContent = tool.format(tool.value);
  }

  return {
    setPlace,
    setToolValue,
    refreshTool,
    setToolAvailable,
    setDepthsPressed,
    setLoading,
    setError,
    setReady,
    setCompass,
    toggleChrome,
    dismissHint,
  };
}
