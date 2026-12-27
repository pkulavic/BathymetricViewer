// Depth overlay: chart-style depth labels anchored to the seafloor, a marker
// at the deepest point, and a legend (color scale, ticks, contour interval,
// units). Contour lines themselves are drawn by the terrain shader; this
// module chooses their interval.
//
// Labels sit on a world-aligned grid whose spacing follows the zoom, so they
// stay attached to the terrain while panning and re-space only when zooming
// across a 1-2-5 step. Each frame the candidates are projected, those off
// screen, behind terrain or crowding a nearer label are dropped, and the rest
// are drawn as pooled DOM elements keyed by grid cell (so they don't flicker).
import * as THREE from "three";
import { COLORMAP } from "./colormap.js";
import { formatNumber, formatLength, getUnits, niceStep, onUnitsChange, setUnits, toDisplay, toMeters } from "./units.js";

const LABEL_SPACING_PX = 120; // target screen distance between labels
const MAX_LABELS = 45;
const OCCLUSION_STEPS = 20;

const $ = (id) => document.getElementById(id);

export function createDepthOverlay({ camera, getExaggeration, getColorCurve, onChange }) {
  const layer = $("depth-labels");
  const legend = $("depth-legend");
  const bar = legend.querySelector(".legend-bar");
  const ticks = legend.querySelector(".legend-ticks");
  const note = legend.querySelector(".legend-note");
  const unitButtons = [...legend.querySelectorAll("[data-unit]")];

  let enabled = false;
  let sampler = null;
  let maxDepth = 1;
  const pool = new Map(); // grid key -> element
  let deepestEl = null;

  // ---- units ----
  for (const b of unitButtons) b.addEventListener("click", () => setUnits(b.dataset.unit));
  onUnitsChange(() => {
    refreshLegend();
    for (const el of pool.values()) el.dataset.meters = ""; // force re-render of text
    onChange();
  });

  // ---- contour interval: ~12 lines over the depth range, in round display units ----
  function contourInterval() {
    const stepDisplay = niceStep(toDisplay(maxDepth) / 12);
    const stepMeters = toMeters(stepDisplay);
    const lead = stepDisplay / 10 ** Math.floor(Math.log10(stepDisplay));
    // Index lines on round numbers: 100 -> 500, 200 -> 1000, 500 -> 1000.
    const index = lead === 5 ? 2 : 5;
    return { stepDisplay, stepMeters, index };
  }

  // ---- legend ----
  function rampColor(t) {
    // Same ramp the shader uses for the ocean: t = 1 shallow, 0 deep.
    const x = Math.min(1, Math.max(0, t)) * (COLORMAP.length - 1);
    const i = Math.floor(x);
    const a = COLORMAP[i];
    const b = COLORMAP[Math.min(i + 1, COLORMAP.length - 1)];
    const f = x - i;
    return a.map((c, k) => Math.round((c + (b[k] - c) * f) * 255));
  }

  function refreshLegend() {
    const units = getUnits();
    for (const b of unitButtons) b.setAttribute("aria-pressed", String(b.dataset.unit === units.id));

    const { depthCurve, shallowEnd } = getColorCurve();
    const stops = [];
    for (let s = 0; s <= 16; s++) {
      const d = s / 16; // fraction of maxDepth
      const [r, g, b] = rampColor(shallowEnd * (1 - Math.pow(d, depthCurve)));
      stops.push(`rgb(${r} ${g} ${b}) ${(d * 100).toFixed(1)}%`);
    }
    bar.style.background = `linear-gradient(to right, ${stops.join(", ")})`;

    const maxDisplay = toDisplay(maxDepth);
    const tickStep = niceStep(maxDisplay / 3);
    ticks.textContent = "";
    for (let v = 0; v <= maxDisplay + 1e-6; v += tickStep) {
      const tick = document.createElement("span");
      tick.style.left = `${(v / maxDisplay) * 100}%`;
      tick.textContent = formatNumber(toMeters(v));
      ticks.appendChild(tick);
    }
    const { stepDisplay } = contourInterval();
    note.textContent = `Contours every ${formatNumber(toMeters(stepDisplay))} ${units.label}`;
  }

  // ---- labels ----
  const v3 = new THREE.Vector3();
  const camPos = new THREE.Vector3();

  function occluded(x, y, z, ve) {
    // March from the camera toward the point; hidden if terrain rises above
    // the line of sight before reaching it.
    for (let s = 1; s < OCCLUSION_STEPS; s++) {
      const t = s / OCCLUSION_STEPS;
      if (t > 0.97) break;
      const px = camPos.x + (x - camPos.x) * t;
      const py = camPos.y + (y - camPos.y) * t;
      const pz = camPos.z + (z - camPos.z) * t;
      const h = sampler.heightAt(px, pz);
      if (h * ve > py) return true;
    }
    return false;
  }

  function project(x, y, z, width, height) {
    v3.set(x, y, z).project(camera);
    if (v3.z > 1 || v3.z < -1) return null;
    return { sx: (v3.x * 0.5 + 0.5) * width, sy: (-v3.y * 0.5 + 0.5) * height };
  }

  function textFor(meters) {
    // Depths are shown as positive numbers (as on charts); land heights get
    // a small triangle.
    return meters <= 0 ? formatNumber(-meters) : `▴${formatNumber(meters)}`;
  }

  function placeLabel(key, sx, sy, meters, kept) {
    let el = pool.get(key);
    if (!el) {
      el = document.createElement("div");
      el.className = "sounding";
      layer.appendChild(el);
      pool.set(key, el);
    }
    if (el.dataset.meters !== String(meters)) {
      el.dataset.meters = String(meters);
      el.textContent = textFor(meters);
      el.classList.toggle("land", meters > 0);
    }
    el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    kept.add(key);
  }

  function update({ width, height, distance, target }) {
    if (!enabled || !sampler) return;
    const ve = getExaggeration();
    camera.getWorldPosition(camPos);

    // Spacing in world meters for ~LABEL_SPACING_PX at the orbit target.
    const worldPerPx = (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / height;
    const spacing = niceStep(worldPerPx * LABEL_SPACING_PX * 1.4);

    // Candidate grid around the orbit target.
    const reach = distance * 3;
    const cx = target.x;
    const cz = target.z;
    const i0 = Math.max(0, Math.ceil((cz - reach) / spacing));
    const i1 = Math.min(Math.floor(sampler.depth / spacing), Math.floor((cz + reach) / spacing));
    const j0 = Math.max(0, Math.ceil((cx - reach) / spacing));
    const j1 = Math.min(Math.floor(sampler.width / spacing), Math.floor((cx + reach) / spacing));

    const candidates = [];
    const margin = 30;
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const x = j * spacing;
        const z = i * spacing;
        const h = sampler.heightAt(x, z);
        if (Number.isNaN(h)) continue;
        const p = project(x, h * ve, z, width, height);
        if (!p || p.sx < -margin || p.sy < -margin || p.sx > width + margin || p.sy > height + margin) continue;
        const d2 = (x - camPos.x) ** 2 + (h * ve - camPos.y) ** 2 + (z - camPos.z) ** 2;
        candidates.push({ key: `${spacing}:${i}:${j}`, x, z, h, ...p, d2 });
      }
    }
    candidates.sort((a, b) => a.d2 - b.d2);

    const kept = new Set();
    // Keep labels out from under the controls (panel, legend, buttons, top
    // bar): seen at their edges, they look like clutter.
    const blocked = [...document.querySelectorAll("#topbar, #panel, #depth-legend, #map-buttons")]
      .filter((el) => !el.hidden && getComputedStyle(el).opacity !== "0")
      .map((el) => el.getBoundingClientRect());
    const underControls = (sx, sy, w) =>
      blocked.some((r) => sx + w / 2 > r.left - 6 && sx - w / 2 < r.right + 6 && sy > r.top - 6 && sy - 18 < r.bottom + 6);
    const boxes = [];
    const overlaps = (sx, sy, w) =>
      boxes.some((b) => Math.abs(b.sx - sx) < (b.w + w) / 2 + 10 && Math.abs(b.sy - sy) < 26);

    // The deepest point first: it always gets its place if visible.
    const deep = sampler.deepest;
    let deepVisible = false;
    if (deep) {
      const p = project(deep.x, deep.height * ve, deep.z, width, height);
      if (p && p.sx > 0 && p.sy > 0 && p.sx < width && p.sy < height && !underControls(p.sx, p.sy - 10, 150) &&
          !occluded(deep.x, deep.height * ve, deep.z, ve)) {
        deepVisible = true;
        if (!deepestEl) {
          deepestEl = document.createElement("div");
          deepestEl.className = "sounding deepest";
          layer.appendChild(deepestEl);
        }
        deepestEl.textContent = `Deepest ${formatLength(-deep.height)}`;
        deepestEl.style.transform = `translate(${p.sx.toFixed(1)}px, ${p.sy.toFixed(1)}px)`;
        boxes.push({ sx: p.sx, sy: p.sy - 14, w: 150 });
      }
    }
    if (deepestEl) deepestEl.hidden = !deepVisible;

    for (const c of candidates) {
      if (kept.size >= MAX_LABELS) break;
      const w = textFor(c.h).length * 7.5 + 8;
      if (overlaps(c.sx, c.sy, w) || underControls(c.sx, c.sy, w)) continue;
      if (occluded(c.x, c.h * ve, c.z, ve)) continue;
      boxes.push({ sx: c.sx, sy: c.sy, w });
      placeLabel(c.key, c.sx, c.sy, c.h, kept);
    }
    for (const [key, el] of pool) {
      if (!kept.has(key)) {
        el.remove();
        pool.delete(key);
      }
    }
  }

  function clear() {
    for (const el of pool.values()) el.remove();
    pool.clear();
    if (deepestEl) deepestEl.hidden = true;
  }

  return {
    setTerrain(newSampler, newMaxDepth) {
      sampler = newSampler;
      maxDepth = newMaxDepth;
      clear();
      refreshLegend();
    },
    clearTerrain() {
      sampler = null;
      clear();
    },
    setEnabled(on) {
      enabled = on;
      document.body.classList.toggle("depths-on", on);
      legend.hidden = !on;
      if (!on) clear();
      else refreshLegend();
    },
    get enabled() {
      return enabled;
    },
    contourInterval,
    update,
    labelCount: () => pool.size + (deepestEl && !deepestEl.hidden ? 1 : 0),
  };
}
