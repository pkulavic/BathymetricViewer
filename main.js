import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import { loadGrid } from "./load_data.js";
import { buildTerrain, createTerrainMaterial, setTerrainBounds, DEFAULT_EXAGGERATION } from "./terrain.js";
import { PLACES, DEFAULT_PLACE_ID } from "./places.js";
import { initUI } from "./ui.js";
import { createDepthOverlay } from "./depth.js";

const { degToRad } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);

// Camera framing. Tilt is measured from straight down; a little tilt makes
// the relief read as 3D without hiding the far edge of the grid.
const HOME_TILT = degToRad(30);
const MAX_TILT = degToRad(80); // never let the camera dip to the horizon
const FIT_MARGIN = 1.1;

// ---------------------------------------------------------------------------
// Renderer, scene, camera and controls are created once and reused for every
// place. Switching places swaps only the terrain mesh. (Previously the whole
// scene was rebuilt per load, and a switch during a load left two renderers
// and two render loops running.)
// ---------------------------------------------------------------------------

const renderer = new THREE.WebGLRenderer();
// Colormap in createBuffer.js was tuned against three r128, whose default
// output was linear. r152+ defaults to sRGB output, which washes it out.
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 1, 1e7);

// Lighting: ambient plus one sun. Math.PI factor: r155+ dropped the legacy pi
// scale from light math, so the original intensities would otherwise render
// ~3.14x dimmer.
const brightness = 0.75;
const ambient = new THREE.AmbientLight(0xffffff, 0.5 * Math.PI * brightness);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffffff, 1 * Math.PI * brightness);
scene.add(sun);

// The sun is fixed to the ground, not the camera: azimuth is a compass bearing
// (0 = from the north, 90 = from the east), elevation is degrees above the
// horizon. North is -z and east is +x in world space.
// Default: from the northwest, 45° up, the usual convention for shaded relief.
// The angled sun lights flat ground less than an overhead one did, so the
// levels are raised a little to keep overall brightness similar. Chosen by
// comparing variants on Hawaii and California.
const sunState = { azimuth: 315, elevation: 45, ambient: 0.55, direct: 1.25 };
function setSun(changes) {
  Object.assign(sunState, changes);
  const az = degToRad(sunState.azimuth);
  const el = degToRad(sunState.elevation);
  sun.position.set(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az));
  ambient.intensity = sunState.ambient * Math.PI * brightness;
  sun.intensity = sunState.direct * Math.PI * brightness;
  requestRender();
}

const { material, uniforms: terrainUniforms } = createTerrainMaterial();

// Vertex grid density. Lighting and color are computed per pixel from the
// height texture, so phones can use every 2nd cell (1/4 of the vertices and
// GPU memory for the index buffer) and still look nearly the same.
const VERTEX_STRIDE = window.matchMedia("(pointer: coarse)").matches ? 2 : 1;

// MapControls: one finger / left mouse pans across the seafloor, pinch / wheel
// zooms, two fingers / right mouse rotate and tilt. We add twist-to-rotate,
// keyboard movement and tap gestures on top (see below).
const controls = new MapControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.zoomToCursor = true;
controls.maxPolarAngle = MAX_TILT;

// The viewport can legitimately report 0 at init — a background tab, or a pane
// that has not been laid out yet. Sizing once at startup then never again bakes
// that in permanently: the canvas stays 0x0 and camera.aspect stays 0/0 = NaN,
// which renders black forever with no error and no way to recover.
//
// Checked per frame rather than from a resize event or ResizeObserver. A resize
// listener misses the initial zero-size case, and observing documentElement is
// unreliable here because the canvas is itself part of what is being measured.
// The comparison below is two integer tests — cheap enough to run every frame.
//
// Touch devices are capped lower: a phone at 3x renders 2.25x the pixels of
// 2x, and per-pixel lighting makes that the dominant cost.
const MAX_PIXEL_RATIO = window.matchMedia("(pointer: coarse)").matches ? 1.5 : 2;

// Returns true if the canvas was resized (and so needs redrawing).
function syncRendererSize() {
  // documentElement.clientWidth excludes the scrollbar; window.innerWidth does
  // not. Sizing a canvas to innerWidth makes the page overflow, which summons a
  // scrollbar, which shrinks innerWidth, which resizes the canvas — an
  // oscillation that settles a few pixels off and never converges.
  const doc = document.documentElement;
  const width = Math.max(1, doc.clientWidth);
  const height = Math.max(1, doc.clientHeight);
  const pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);

  const canvas = renderer.domElement;
  if (
    canvas.width === Math.floor(width * pixelRatio) &&
    canvas.height === Math.floor(height * pixelRatio)
  ) {
    return false;
  }

  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  return true;
}

// ---------------------------------------------------------------------------
// Views: a view is { target, distance, polar, azimuth } — the same spherical
// coordinates OrbitControls uses. azimuth 0 = looking north (rows run north to
// south along +z, columns west to east along +x).
// ---------------------------------------------------------------------------

let terrainMesh = null;
let terrainBox = null;
let terrainStats = null;

function currentView() {
  return {
    target: controls.target.clone(),
    distance: controls.getDistance(),
    polar: controls.getPolarAngle(),
    azimuth: controls.getAzimuthalAngle(),
  };
}

function applyView(view) {
  controls.target.copy(view.target);
  const offset = new THREE.Vector3().setFromSpherical(
    new THREE.Spherical(view.distance, view.polar, view.azimuth)
  );
  camera.position.copy(view.target).add(offset);
  camera.lookAt(view.target);
  controls.update();
}

// The part of the screen not covered by the top bar or a bottom sheet, as an
// NDC y-range. A floating side card doesn't count: the map shows beside it.
function unobstructedBand() {
  const h = Math.max(1, document.documentElement.clientHeight);
  const w = Math.max(1, document.documentElement.clientWidth);
  const top = document.getElementById("topbar").getBoundingClientRect().bottom;
  const panel = document.getElementById("panel").getBoundingClientRect();
  const bottom = panel.width > 0.6 * w && panel.bottom >= h - 1 ? panel.top : h;
  return { yTop: 1 - (2 * top) / h, yBottom: 1 - (2 * bottom) / h };
}

// Frame the grid for the current screen, from the north at HOME_TILT.
//
// Solved numerically, by projecting the grid's corners and adjusting, because
// the tilt makes the near edge loom larger than the far one, so a flat fit
// either crops the near edge or wastes the top of the screen.
//
// When the screen and grid shapes differ a lot (a wide grid on a tall phone),
// showing all of it leaves the grid as a thin strip. So the long axis may
// overflow by up to MAX_OVERFLOW; the rest stays on screen.
const MAX_OVERFLOW = 0.3; // fraction of the grid's long axis allowed off screen
function homeView() {
  const center = terrainBox.getCenter(new THREE.Vector3()).setY(0);
  const size = terrainBox.getSize(new THREE.Vector3());
  const corners = [];
  for (const x of [terrainBox.min.x, terrainBox.max.x]) {
    for (const z of [terrainBox.min.z, terrainBox.max.z]) {
      corners.push(new THREE.Vector3(x, 0, z));
    }
  }
  const { yTop, yBottom } = unobstructedBand();
  const bandHalf = (yTop - yBottom) / 2;
  const bandMid = (yTop + yBottom) / 2;

  const probe = camera.clone();
  const view = {
    target: center.clone(),
    distance: Math.max(size.x, size.z),
    polar: HOME_TILT,
    azimuth: 0,
  };
  const ndc = new THREE.Vector3();
  const tanHalfV = Math.tan(degToRad(camera.fov) / 2);

  for (let i = 0; i < 12; i++) {
    probe.position
      .setFromSpherical(new THREE.Spherical(view.distance, view.polar, view.azimuth))
      .add(view.target);
    probe.lookAt(view.target);
    probe.updateMatrixWorld();

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of corners) {
      ndc.copy(c).project(probe);
      minX = Math.min(minX, ndc.x); maxX = Math.max(maxX, ndc.x);
      minY = Math.min(minY, ndc.y); maxY = Math.max(maxY, ndc.y);
    }
    // How many times too big the grid is, per axis (1 = exact fit).
    const rx = ((maxX - minX) / 2) * FIT_MARGIN;
    const ry = ((maxY - minY) / 2 / bandHalf) * FIT_MARGIN;
    const contain = Math.max(rx, ry);
    const scale = Math.max(Math.sqrt(rx * ry), contain * (1 - MAX_OVERFLOW));
    view.distance *= scale;

    // Re-centre: slide the target along the ground so the projected grid sits
    // in the middle of the unobstructed band. (Azimuth is 0: screen-up = -z.)
    const halfGroundV = (view.distance * tanHalfV) / Math.cos(view.polar);
    const halfGroundH = view.distance * tanHalfV * probe.aspect;
    view.target.z -= ((minY + maxY) / 2 - bandMid) * halfGroundV;
    view.target.x += ((minX + maxX) / 2) * halfGroundH;
  }
  return view;
}

// ---- animated camera moves (home, north-up) ----
let flight = null;

function flyTo(to, duration = 650) {
  const from = currentView();
  // Turn the short way round.
  const dAz = Math.atan2(Math.sin(to.azimuth - from.azimuth), Math.cos(to.azimuth - from.azimuth));
  flight = {
    from,
    to: { ...to, azimuth: from.azimuth + dAz },
    start: performance.now(),
    duration,
  };
}

function stepFlight(now) {
  const t = Math.min(1, (now - flight.start) / flight.duration);
  const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const { from, to } = flight;
  applyView({
    target: from.target.clone().lerp(to.target, e),
    // Geometric, so zooming feels uniform across orders of magnitude.
    distance: from.distance * Math.pow(to.distance / from.distance, e),
    polar: THREE.MathUtils.lerp(from.polar, to.polar, e),
    azimuth: THREE.MathUtils.lerp(from.azimuth, to.azimuth, e),
  });
  if (t >= 1) flight = null;
}

function goHome() {
  if (terrainBox) flyTo(homeView());
}

function northUp() {
  if (!terrainBox) return;
  flyTo({ ...currentView(), azimuth: 0, polar: Math.min(controls.getPolarAngle(), HOME_TILT) });
}

controls.addEventListener("start", () => {
  flight = null;
  ui.dismissHint();
});

function rotateAroundTarget(angle) {
  const offset = camera.position.clone().sub(controls.target);
  offset.applyAxisAngle(UP, angle);
  camera.position.copy(controls.target).add(offset);
}

// ---------------------------------------------------------------------------
// Touch extras: twist to rotate, tap to hide chrome, double-tap to go home.
// MapControls already handles one-finger pan, pinch zoom, and two-finger drag
// (horizontal rotates, vertical tilts).
// ---------------------------------------------------------------------------

const canvas = renderer.domElement;
const touches = new Map();
let twistAngle = null;
let tap = null; // { x, y, t } of a gesture that may still turn out to be a tap
let lastTapTime = -Infinity;
let tapTimer = null;
let lastPointerType = "mouse";

function touchAngle() {
  const [a, b] = [...touches.values()];
  return Math.atan2(b.y - a.y, b.x - a.x);
}

canvas.addEventListener("pointerdown", (e) => {
  lastPointerType = e.pointerType;
  if (e.pointerType !== "touch") return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  tap = touches.size === 1 ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
  twistAngle = touches.size === 2 ? touchAngle() : null;
});

canvas.addEventListener("pointermove", (e) => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) tap = null;
  if (touches.size === 2 && twistAngle !== null) {
    const angle = touchAngle();
    const delta = Math.atan2(Math.sin(angle - twistAngle), Math.cos(angle - twistAngle));
    twistAngle = angle;
    // Positive screen angle = clockwise (y points down); positive azimuth
    // turns the map clockwise too, so the map follows the fingers.
    rotateAroundTarget(delta);
  }
});

function endTouch(e) {
  if (!touches.delete(e.pointerId)) return;
  twistAngle = touches.size === 2 ? touchAngle() : null;
  if (e.type !== "pointerup" || !tap || touches.size !== 0) return;

  // Event timestamps, not performance.now(): on a busy frame the handler can
  // run well after the finger lifted, and a quick tap would read as a hold.
  const now = e.timeStamp;
  const wasTap = now - tap.t < 300;
  tap = null;
  if (!wasTap) return;

  if (now - lastTapTime < 300) {
    clearTimeout(tapTimer);
    lastTapTime = -Infinity;
    goHome();
  } else {
    lastTapTime = now;
    // Wait to see whether this is the first half of a double-tap.
    tapTimer = setTimeout(() => ui.toggleChrome(), 300);
  }
}
canvas.addEventListener("pointerup", endTouch);
canvas.addEventListener("pointercancel", endTouch);

canvas.addEventListener("dblclick", () => {
  if (lastPointerType === "mouse") goHome();
});

// ---------------------------------------------------------------------------
// Keyboard (desktop): WASD / arrows move, Q/E rotate, R/F zoom.
// ---------------------------------------------------------------------------

const KEYS = new Set([
  "KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "KeyR", "KeyF",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
]);
const held = new Set();

window.addEventListener("keydown", (e) => {
  if (!KEYS.has(e.code) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
  held.add(e.code);
  e.preventDefault();
});
window.addEventListener("keyup", (e) => held.delete(e.code));
window.addEventListener("blur", () => held.clear());

function stepKeys(dt) {
  if (!held.size || !terrainBox) return;
  flight = null;
  const axis = (pos, neg) => (held.has(pos) ? 1 : 0) - (held.has(neg) ? 1 : 0);
  const forwardAmt = axis("KeyW", "KeyS") + axis("ArrowUp", "ArrowDown");
  const rightAmt = axis("KeyD", "KeyA") + axis("ArrowRight", "ArrowLeft");
  const turn = axis("KeyE", "KeyQ");
  const zoom = axis("KeyF", "KeyR");

  // Speeds scale with distance so movement feels the same at any zoom.
  const distance = controls.getDistance();
  const forward = controls.target.clone().sub(camera.position).setY(0).normalize();
  const right = new THREE.Vector3().crossVectors(forward, UP);
  const step = forward
    .multiplyScalar(forwardAmt)
    .add(right.multiplyScalar(rightAmt))
    .multiplyScalar(distance * 0.8 * dt);
  camera.position.add(step);
  controls.target.add(step);

  if (turn) rotateAroundTarget(turn * 1.2 * dt);

  if (zoom) {
    const offset = camera.position.clone().sub(controls.target);
    const next = THREE.MathUtils.clamp(
      offset.length() * Math.exp(zoom * 1.2 * dt),
      controls.minDistance,
      controls.maxDistance
    );
    camera.position.copy(controls.target).add(offset.setLength(next));
  }
}

// ---------------------------------------------------------------------------
// Loading places
// ---------------------------------------------------------------------------

let loadController = null;
let pendingReady = false;

function removeTerrain() {
  if (!terrainMesh) return;
  scene.remove(terrainMesh);
  terrainMesh.geometry.dispose();
  terrainUniforms.heightMap.value?.dispose();
  terrainUniforms.heightMap.value = null;
  terrainMesh = null;
  terrainBox = null;
  depthOverlay.clearTerrain();
  requestRender();
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

async function showPlace(place) {
  // Cancel any load still in flight; its results are discarded below.
  loadController?.abort();
  const controller = (loadController = new AbortController());
  const { signal } = controller;

  flight = null;
  pendingReady = false;
  // Free the old mesh before downloading the next one: on a phone, holding
  // both at once is what runs out of memory.
  removeTerrain();
  ui.setPlace(place);
  // Inland places have no ocean: no Sea tool, and a sea-level line instead
  // of a coastline.
  terrainUniforms.inland.value = place.inland ? 1 : 0;
  ui.setToolAvailable("sea", !place.inland);
  applyCoastline();
  // Each place opens at its own vertical exaggeration: 8x flatters a 6 km
  // ocean basin but turns the hills around a 100 m-deep bay into spikes.
  const exaggeration = place.exaggeration ?? DEFAULT_EXAGGERATION;
  setExaggeration(exaggeration);
  ui.setToolValue("relief", exaggeration);
  ui.setLoading(`Loading ${place.title}…`);

  let result;
  try {
    result = await loadGrid(`data/${place.id}`, { signal });
    if (signal.aborted) return;
    // Let the browser paint the loading state before the synchronous build.
    await nextFrame();
    if (signal.aborted) return;
  } catch (error) {
    if (signal.aborted) return;
    console.error(error);
    ui.setError(`Couldn't load ${place.title}. ${error.message}`);
    return;
  }

  const terrain = buildTerrain(result.header, result.heights, {
    stride: VERTEX_STRIDE,
    exaggeration: terrainUniforms.exaggeration.value,
  });
  terrainUniforms.heightMap.value = terrain.texture;
  terrainUniforms.heightTexel.value.set(1 / result.header.ncols, 1 / result.header.nrows);
  terrainUniforms.maxDepth.value = terrain.stats.maxDepth;
  terrainStats = terrain.stats;
  depthOverlay.setTerrain(terrain.sampler, terrain.stats, { inland: Boolean(place.inland) });
  applyContours();
  terrainMesh = new THREE.Mesh(terrain.geometry, material);
  scene.add(terrainMesh);
  updateTerrainExtent();

  const radius = terrainBox.getBoundingSphere(new THREE.Sphere()).radius;
  controls.minDistance = radius * 0.02;
  controls.maxDistance = radius * 3;
  // Keep panning within the grid.
  controls.cursor.copy(terrainBox.getCenter(new THREE.Vector3())).setY(0);
  controls.maxTargetRadius = Math.max(terrainBox.max.x - terrainBox.min.x, terrainBox.max.z - terrainBox.min.z) / 2;

  syncRendererSize(); // homeView needs the real aspect ratio
  applyView(homeView());
  pendingReady = true;
  requestRender();
}

// The vertex shader raises the terrain by the exaggeration, so its bounds
// (used for framing, culling and the camera's clipping range) follow it.
function updateTerrainExtent() {
  setTerrainBounds(terrainMesh.geometry, terrainStats, terrainUniforms.exaggeration.value);
  terrainBox = terrainMesh.geometry.boundingBox.clone();
  const radius = terrainBox.getBoundingSphere(new THREE.Sphere()).radius;
  camera.near = radius * 0.002;
  camera.far = radius * 8;
  camera.updateProjectionMatrix();
}

// Vertical exaggeration: a shader uniform, so changing it is free — no
// geometry rebuild. Kept across place switches.
function setExaggeration(value) {
  terrainUniforms.exaggeration.value = value;
  if (terrainMesh) updateTerrainExtent();
  requestRender();
}

// Sea level relative to today (m), for the Sea tool. The shoreline is drawn
// only when it differs from today's, where it marks something new.
function setSeaLevel(value) {
  terrainUniforms.seaLevel.value = value;
  applyCoastline();
  requestRender();
}

// The coastline is drawn where it says something new: a moved sea level, or
// inland, the outline of dry land below sea level.
function applyCoastline() {
  const inland = terrainUniforms.inland.value > 0.5;
  terrainUniforms.coastline.value = inland ? 0.7 : Math.abs(terrainUniforms.seaLevel.value) >= 0.5 ? 0.55 : 0;
}

// ---- depth overlay: labels, deepest point, legend and contour lines ----
const DEPTHS_KEY = "bathy.depths";
const depthOverlay = createDepthOverlay({
  camera,
  getExaggeration: () => terrainUniforms.exaggeration.value,
  getColorCurve: () => ({
    depthCurve: terrainUniforms.depthCurve.value,
    shallowEnd: terrainUniforms.shallowEnd.value,
  }),
  onChange() {
    // Units changed: contour spacing and value labels follow.
    applyContours();
    ui.refreshTool("sea");
    requestRender();
  },
});

function applyContours() {
  const { stepMeters, index } = depthOverlay.contourInterval();
  terrainUniforms.contourInterval.value = stepMeters;
  terrainUniforms.contourIndex.value = index;
  terrainUniforms.contourStrength.value = depthOverlay.enabled ? 1 : 0;
}

function setDepths(on) {
  depthOverlay.setEnabled(on);
  ui.setDepthsPressed(on);
  applyContours();
  try {
    localStorage.setItem(DEPTHS_KEY, on ? "1" : "0");
  } catch {
    // Not remembered, but still applied.
  }
  requestRender();
}

function placeFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  return PLACES.find((p) => p.id === id) || PLACES.find((p) => p.id === DEFAULT_PLACE_ID);
}

const ui = initUI({
  onPlaceSelected(id) {
    history.replaceState(null, "", `#${id}`);
    showPlace(PLACES.find((p) => p.id === id));
  },
  onHome: goHome,
  onNorthUp: northUp,
  onToggleDepths: setDepths,
  exaggeration: { initial: DEFAULT_EXAGGERATION, onChange: setExaggeration },
  sun: { initial: sunState.azimuth, onChange: (azimuth) => setSun({ azimuth }) },
  sea: { initial: 0, onChange: setSeaLevel },
});

window.addEventListener("hashchange", () => showPlace(placeFromHash()));

// ---------------------------------------------------------------------------
// Render loop: ticks every frame (cheap) but only draws when something has
// changed, so an idle map costs no GPU time or battery. Camera movement of any
// kind (gestures, keys, flights, damping) arrives as the controls' "change"
// event; anything else that changes the picture calls requestRender().
// ---------------------------------------------------------------------------

let needsRender = true;
let framesRendered = 0;
const requestRender = () => {
  needsRender = true;
};
controls.addEventListener("change", requestRender);

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  if (syncRendererSize()) requestRender();
  if (flight) {
    stepFlight(performance.now());
  } else {
    stepKeys(dt);
    controls.update(); // advances damping; fires "change" if the camera moved
  }
  ui.setCompass(controls.getAzimuthalAngle());
  if (!needsRender || contextLost) return;
  needsRender = false;
  renderer.render(scene, camera);
  framesRendered++;
  if (depthOverlay.enabled && terrainMesh) {
    depthOverlay.update({
      width: document.documentElement.clientWidth,
      height: document.documentElement.clientHeight,
      distance: controls.getDistance(),
      target: controls.target,
    });
  }
  if (pendingReady) {
    pendingReady = false;
    ui.setReady();
  }
}

// ---------------------------------------------------------------------------
// WebGL context loss. Mobile browsers drop the GPU context when the tab is
// backgrounded or memory runs short. three.js already restores its resources
// (all our textures and buffers keep their source data); we pause drawing,
// redraw on restore, and offer a reload if the context doesn't come back.
// ---------------------------------------------------------------------------

let contextLost = false;
let contextLostTimer = null;
canvas.addEventListener("webglcontextlost", () => {
  contextLost = true;
  clearTimeout(contextLostTimer);
  contextLostTimer = setTimeout(() => {
    ui.setError("The browser unloaded the map to save memory.");
  }, 4000);
});
canvas.addEventListener("webglcontextrestored", () => {
  contextLost = false;
  clearTimeout(contextLostTimer);
  if (terrainMesh) ui.setReady();
  requestRender();
});

// Hook for the tests and for tuning in the console, e.g.
//   __bathy.set("depthCurve", 0.6)
window.__bathy = {
  view: currentView,
  framesRendered: () => framesRendered,
  get: (name) => terrainUniforms[name].value,
  extent: () => {
    const size = terrainBox.getSize(new THREE.Vector3());
    return { x: size.x, z: size.z };
  },
  sun: () => ({ ...sunState }),
  depthStats: () => depthOverlay.stats(),
  depthLabels: () =>
    [...document.querySelectorAll("#depth-labels .sounding:not([hidden])")].map((el) => el.textContent),
  setSun,
  set(name, value) {
    terrainUniforms[name].value = value;
    requestRender();
  },
};

setSun({});
setDepths((() => {
  try {
    return localStorage.getItem(DEPTHS_KEY) === "1";
  } catch {
    return false;
  }
})());
showPlace(placeFromHash());
animate();
