// GPU terrain: a flat grid of vertices displaced in the vertex shader by a
// height texture, with per-pixel normals and colors.
//
// The texture is RGBA half-float, one texel per grid cell:
//   R = elevation (m)   G = dh/dx   B = dh/dz   (slopes, m per m)
//   A = 1 for real data, 0 for NODATA (those cells are not drawn)
// Storing slopes lets the fragment shader rebuild the surface normal for any
// vertical exaggeration without touching geometry. Lighting detail therefore
// comes from the texture rather than the vertex count, so phones can use a
// coarser vertex grid (see `stride`) and look nearly the same.
//
// Vertical exaggeration, the colormap and its depth range are uniforms:
// changing them costs nothing.
import * as THREE from "three";
import { COLORMAP, LAND_MAX_M, LAND_STOPS } from "./colormap.js";

// World units are meters in all three axes, so 1x exaggeration is true scale.
// Horizontal cell size comes from each grid's header (see load_data.js).
export const DEFAULT_EXAGGERATION = 8;

const toHalf = THREE.DataUtils.toHalfFloat;

// ---------------------------------------------------------------------------
// Material: three's Phong material (so lighting matches what was there before)
// with the terrain injected into its shaders.
// ---------------------------------------------------------------------------

export function createTerrainMaterial() {
  const uniforms = {
    heightMap: { value: null },
    colormap: { value: createColormapTexture() },
    exaggeration: { value: DEFAULT_EXAGGERATION },
    maxDepth: { value: 1 }, // meters, positive: the bottom of the ocean ramp
    landMax: { value: LAND_MAX_M }, // meters: the top of the land ramp
    // Ocean ramp shaping: t = shallowEnd * (1 - (depth / maxDepth) ^ depthCurve).
    // depthCurve < 1 spends more of the ramp on shallow water (shelves are a
    // few hundred meters against a ~6 km range); shallowEnd < 1 stops short of
    // the palest colors so shallow water doesn't read as ice.
    // Sea level (m, relative to today) for the Sea tool: everything is colored
    // as land or sea relative to it. coastline > 0 draws the shoreline.
    seaLevel: { value: 0 },
    coastline: { value: 0 },
    // Depth contours (isobaths), when the depth overlay is on: a line every
    // contourInterval meters below sea level, every contourIndex-th stronger.
    contourInterval: { value: 500 },
    contourIndex: { value: 5 },
    contourStrength: { value: 0 },
    heightTexel: { value: new THREE.Vector2(1, 1) }, // 1 / texture size
    // 1 for inland places (Death Valley): no ocean at all, so land below sea
    // level is dry land, colored as land with a salt-flat tint, and contours
    // follow elevation rather than depth.
    inland: { value: 0 },
    depthCurve: { value: 0.6 }, // chosen by eye on Hawaii and California
    shallowEnd: { value: 0.9 },
  };

  const material = new THREE.MeshPhongMaterial({
    side: THREE.DoubleSide,
    shininess: 1,
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D heightMap;
        uniform float exaggeration;
        attribute vec2 terrainUv;
        varying vec2 vTerrainUv;`
      )
      // Normals are computed per pixel in the fragment shader.
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
      .replace(
        "#include <begin_vertex>",
        `vec3 transformed = vec3(position);
        transformed.y = texture(heightMap, terrainUv).r * exaggeration;
        vTerrainUv = terrainUv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D heightMap;
        uniform sampler2D colormap;
        uniform float exaggeration;
        uniform float maxDepth;
        uniform float landMax;
        uniform float depthCurve;
        uniform float shallowEnd;
        uniform float seaLevel;
        uniform float coastline;
        uniform float contourInterval;
        uniform float contourIndex;
        uniform float contourStrength;
        uniform vec2 heightTexel;
        uniform float inland;

        // Height smoothed over ~2 cells, for contours only: on flat, slightly
        // bumpy seafloor the raw height crosses a contour value in countless
        // tiny loops that read as speckle.
        float smoothedHeight(vec2 uv) {
          vec2 o = heightTexel * 2.0;
          return (texture(heightMap, uv).r
                + texture(heightMap, uv + vec2(o.x, 0.0)).r
                + texture(heightMap, uv - vec2(o.x, 0.0)).r
                + texture(heightMap, uv + vec2(0.0, o.y)).r
                + texture(heightMap, uv - vec2(0.0, o.y)).r) * 0.2;
        }

        // 0..1 coverage of a depth contour at this pixel. Lines stay ~1 px
        // wide at any zoom (screen-space derivative) and fade out where they
        // would be closer together than a few pixels.
        // The value is depth (positive down) normally, elevation when inland.
        float contourLine(float value) {
          if (contourStrength <= 0.0 || (inland < 0.5 && value <= 0.0)) return 0.0;
          float f = value / contourInterval;
          float w = fwidth(f);
          float dist = abs(fract(f + 0.5) - 0.5);           // to the nearest line
          float k = floor(f + 0.5);
          // No line at 0 m: sea level is already the coastline, and tidal
          // flats sit just below it.
          if (inland < 0.5 && k < 1.0) return 0.0;
          if (abs(k) < 0.5) return 0.0; // 0 m is drawn as the coast / sea-level line
          float isIndex = step(abs(mod(abs(k), contourIndex)), 0.5);
          float width = mix(0.8, 1.6, isIndex);
          float line = 1.0 - smoothstep(0.0, max(width * w, 1e-4), dist); // never 0-wide: see shore
          float crowding = 1.0 - smoothstep(0.12, 0.35, w);  // lines < ~3-8 px apart
          return line * crowding * mix(0.38, 0.75, isIndex) * contourStrength;
        }
        varying vec2 vTerrainUv;

        // colormap: 256x2, row 0 = ocean (deep -> shallow), row 1 = land
        // (sea level -> landMax). Sampled at texel centers along each row.
        vec3 ramp(float t, float row) {
          return texture(colormap, vec2(0.5 / 256.0 + clamp(t, 0.0, 1.0) * (255.0 / 256.0), row)).rgb;
        }
        // Inland: land colors throughout; below sea level fades to salt flat.
        vec3 inlandColor(float h) {
          vec3 c = ramp(max(h, 0.0) / landMax, 0.75);
          return h < 0.0 ? mix(c, vec3(0.91, 0.87, 0.77), clamp(0.35 - h / 60.0, 0.0, 1.0)) : c;
        }
        vec3 terrainColor(float h) {
          if (h > 0.0) return ramp(h / landMax, 0.75);
          float depth = clamp(-h / maxDepth, 0.0, 1.0);
          return ramp(shallowEnd * (1.0 - pow(depth, depthCurve)), 0.25);
        }`
      )
      .replace(
        "#include <color_fragment>",
        `vec4 terrainSample = texture(heightMap, vTerrainUv);
        if (terrainSample.a < 0.5) discard; // NODATA
        // Heights relative to the chosen sea level (0 = today).
        float relHeight = inland > 0.5 ? terrainSample.r : terrainSample.r - seaLevel;
        diffuseColor.rgb = inland > 0.5 ? inlandColor(relHeight) : terrainColor(relHeight);
        // Shoreline: ~1 px wide at any zoom, via the screen-space derivative.
        // Faded out where the ground changes by tens of meters per pixel
        // (rugged terrain seen from afar): there a "1 px" line would swell
        // into wide bands across every slope near the level.
        float shoreW = fwidth(relHeight);
        // (max: on dead-flat ground, e.g. a dry lake bed, fwidth is exactly 0,
        // and smoothstep with equal edges is undefined: it lit whole playas.)
        float shore = coastline * (1.0 - smoothstep(0.0, max(1.2 * shoreW, 0.05), abs(relHeight)))
                    * (1.0 - smoothstep(12.0, 30.0, shoreW));
        // Inland, the sea-level line is light blue: it outlines dry land below
        // sea level rather than a coast.
        diffuseColor.rgb = mix(diffuseColor.rgb, inland > 0.5 ? vec3(0.55, 0.85, 1.0) : vec3(1.0), shore);
        // Contours follow the data's own depths (today's sea level), or
        // elevation inland.
        float contour = 0.0;
        if (contourStrength > 0.0) {
          float hs = smoothedHeight(vTerrainUv);
          contour = contourLine(inland > 0.5 ? hs : -hs);
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), contour);`
      )
      .replace(
        "#include <normal_fragment_begin>",
        // The surface is y = exaggeration * h(x, z), so its normal is
        // (-e*dh/dx, 1, -e*dh/dz). Mesh is untransformed: object = world.
        // Not flipped for back faces: the terrain is a heightfield, and its
        // "up" is up whichever side the triangle winding says is front.
        `float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
        vec3 terrainNormal = normalize(vec3(
          -terrainSample.g * exaggeration, 1.0, -terrainSample.b * exaggeration));
        vec3 normal = normalize((viewMatrix * vec4(terrainNormal, 0.0)).xyz);
        vec3 nonPerturbedNormal = normal;`
      );
  };

  return { material, uniforms };
}

function createColormapTexture() {
  const data = new Uint8Array(256 * 2 * 4);
  const put = (row, i, [r, g, b]) => data.set([r, g, b, 1].map((c) => Math.round(c * 255)), (row * 256 + i) * 4);
  COLORMAP.forEach((rgb, i) => put(0, i, rgb));
  for (let i = 0; i < 256; i++) put(1, i, landColor((i / 255) * LAND_MAX_M));
  // 8-bit so it can be linearly filtered everywhere (float textures can't be
  // on iOS); the ramps are smooth enough that 8 bits per channel is plenty.
  const texture = new THREE.DataTexture(data, 256, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export function landColor(elevation) {
  for (let i = 1; i < LAND_STOPS.length; i++) {
    const [e1, c1] = LAND_STOPS[i];
    if (elevation <= e1 || i === LAND_STOPS.length - 1) {
      const [e0, c0] = LAND_STOPS[i - 1];
      const t = Math.min(1, Math.max(0, (elevation - e0) / (e1 - e0)));
      return c0.map((c, k) => c + (c1[k] - c) * t);
    }
  }
  return LAND_STOPS[0][1];
}

// ---------------------------------------------------------------------------
// Per-grid data: the height/slope texture, the vertex grid, and stats.
// ---------------------------------------------------------------------------

// `heights`: Float32Array of ncols * nrows elevations in meters, row-major,
// row 0 = north (see load_data.js). `stride`: use every Nth cell as a vertex.
export function buildTerrain(header, heights, { stride = 1, exaggeration = DEFAULT_EXAGGERATION } = {}) {
  const { ncols: w, nrows: h, NODATA_value, cellSizeX, cellSizeZ } = header;
  const cell = { x: cellSizeX, z: cellSizeZ };
  const valid = validMask(heights, Number.isFinite(NODATA_value) ? NODATA_value : null);
  const stats = gridStats(heights, valid);
  const filled = valid ? fillNodata(heights, valid, w, h) : heights;
  return {
    texture: createHeightTexture(w, h, filled, valid, cell),
    geometry: createGridGeometry(w, h, stride, stats, exaggeration, cell),
    stats,
    sampler: createSampler(w, h, heights, valid, cell),
  };
}

// Exact heights for reading numbers off the map (depth labels). The texture
// holds half-floats (±4 m at 6 km), so keep the data itself: whole meters in
// an Int16Array, 2 bytes per cell. World x = column * cell.x, z = row * cell.z.
const NO_HEIGHT = -32768;
function createSampler(w, h, heights, valid, cell) {
  const data = new Int16Array(w * h);
  let deepest = -1;
  for (let k = 0; k < data.length; k++) {
    const real = !valid || valid[k];
    data[k] = real ? Math.round(heights[k]) : NO_HEIGHT;
    if (real && (deepest < 0 || data[k] < data[deepest])) deepest = k;
  }
  const width = (w - 1) * cell.x;
  const depth = (h - 1) * cell.z;
  return {
    width,
    depth,
    // Height (m) of the cell nearest world (x, z), or NaN outside / NODATA.
    heightAt(x, z) {
      const j = Math.round(x / cell.x);
      const i = Math.round(z / cell.z);
      if (i < 0 || j < 0 || i >= h || j >= w) return NaN;
      const v = data[i * w + j];
      return v === NO_HEIGHT ? NaN : v;
    },
    deepest:
      deepest < 0 ? null : { x: (deepest % w) * cell.x, z: Math.floor(deepest / w) * cell.z, height: data[deepest] },
  };
}

// Uint8Array (1 = real data), or null when every cell is real.
function validMask(heights, nodata) {
  let mask = null;
  for (let k = 0; k < heights.length; k++) {
    const e = heights[k];
    if (Number.isNaN(e) || e === nodata) {
      mask ??= new Uint8Array(heights.length).fill(1);
      mask[k] = 0;
    }
  }
  return mask;
}

function gridStats(heights, valid) {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  for (let k = 0; k < heights.length; k++) {
    if (valid && !valid[k]) continue;
    const e = heights[k];
    if (e < min) min = e;
    if (e > max) max = e;
    count++;
  }
  return { min, max, maxDepth: robustMaxDepth(heights, valid, min, count) };
}

// The bottom of the ocean color ramp: the depth that only 1 cell in 10,000
// is deeper than. Using the single deepest cell let isolated one-cell spikes
// (California has 5 cells deeper than 5,100 m) set every color in the grid.
// Real deep features (a trench floor) cover far more cells than that.
const DEPTH_QUANTILE = 1e-4;
function robustMaxDepth(heights, valid, min, count) {
  if (min >= 0) return 1;
  const BIN_M = 5;
  const bins = new Uint32Array(Math.ceil(-min / BIN_M) + 1);
  for (let k = 0; k < heights.length; k++) {
    if (valid && !valid[k]) continue;
    const e = heights[k];
    if (e < 0) bins[Math.floor(-e / BIN_M)]++;
  }
  const allowed = count * DEPTH_QUANTILE;
  let deeper = 0;
  for (let b = bins.length - 1; b > 0; b--) {
    deeper += bins[b];
    if (deeper > allowed) return Math.max(1, b * BIN_M);
  }
  return 1;
}

// Give each NODATA cell the value of its nearest real cell (breadth-first
// from the real ones), so slopes next to a gap stay sane. The cells are
// still flagged in the texture's alpha and not drawn.
function fillNodata(heights, valid, w, h) {
  const out = Float32Array.from(heights);
  const done = Uint8Array.from(valid);
  const queue = new Int32Array(heights.length);
  let head = 0;
  let tail = 0;
  for (let k = 0; k < heights.length; k++) if (done[k]) queue[tail++] = k;
  while (head < tail) {
    const k = queue[head++];
    const i = (k / w) | 0;
    const j = k - i * w;
    for (const nb of [j > 0 ? k - 1 : -1, j < w - 1 ? k + 1 : -1, i > 0 ? k - w : -1, i < h - 1 ? k + w : -1]) {
      if (nb >= 0 && !done[nb]) {
        done[nb] = 1;
        out[nb] = out[k];
        queue[tail++] = nb;
      }
    }
  }
  return out;
}

function createHeightTexture(w, h, heights, valid, cell) {
  const data = new Uint16Array(w * h * 4);
  const one = toHalf(1);
  const zero = toHalf(0);
  for (let i = 0; i < h; i++) {
    const up = i > 0 ? -w : 0;
    const down = i < h - 1 ? w : 0;
    const dz = ((up ? 1 : 0) + (down ? 1 : 0)) * cell.z;
    for (let j = 0; j < w; j++) {
      const k = i * w + j;
      const left = j > 0 ? -1 : 0;
      const right = j < w - 1 ? 1 : 0;
      const dx = (right - left) * cell.x;
      // Central differences (one-sided at the edges).
      const gx = (heights[k + right] - heights[k + left]) / dx;
      const gz = (heights[k + down] - heights[k + up]) / dz;
      const p = k * 4;
      data[p] = toHalf(heights[k]);
      data[p + 1] = toHalf(gx);
      data[p + 2] = toHalf(gz);
      data[p + 3] = !valid || valid[k] ? one : zero;
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  // Half-float is linearly filterable in WebGL2 everywhere (full float isn't
  // on iOS), so normals and colors interpolate smoothly between cells.
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function createGridGeometry(w, h, stride, stats, exaggeration, cell) {
  const cols = Math.floor((w - 1) / stride) + 1;
  const rows = Math.floor((h - 1) / stride) + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const v = i * cols + j;
      positions[v * 3] = j * stride * cell.x;
      positions[v * 3 + 2] = i * stride * cell.z;
      // Texel centers, so each vertex reads exactly its own cell.
      uvs[v * 2] = (j * stride + 0.5) / w;
      uvs[v * 2 + 1] = (i * stride + 0.5) / h;
    }
  }

  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let n = 0;
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      indices[n++] = a;
      indices[n++] = a + 1;
      indices[n++] = a + cols;
      indices[n++] = a + 1;
      indices[n++] = a + cols + 1;
      indices[n++] = a + cols;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("terrainUv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  setTerrainBounds(geometry, stats, exaggeration);
  return geometry;
}

// The vertex shader moves vertices vertically, so the bounds three would
// compute from the flat positions are wrong; set them from the data. Call
// again whenever the exaggeration changes.
export function setTerrainBounds(geometry, stats, exaggeration) {
  const positions = geometry.getAttribute("position");
  const last = positions.count - 1;
  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(0, stats.min * exaggeration, 0),
    new THREE.Vector3(positions.getX(last), stats.max * exaggeration, positions.getZ(last))
  );
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
}
