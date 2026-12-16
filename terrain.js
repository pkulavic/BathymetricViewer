// GPU terrain: a flat grid of vertices displaced in the vertex shader by a
// height texture, with per-pixel normals and colors.
//
// The texture is RGBA half-float, one texel per grid cell:
//   R = elevation (m)   G = dh/dx   B = dh/dz   (slopes, m per m)
// Storing slopes lets the fragment shader rebuild the surface normal for any
// vertical exaggeration without touching geometry. Lighting detail therefore
// comes from the texture rather than the vertex count, so phones can use a
// coarser vertex grid (see `stride`) and look nearly the same.
//
// Vertical exaggeration, the colormap and its depth range are uniforms:
// changing them costs nothing.
import * as THREE from "three";
import { COLORMAP } from "./colormap.js";

// Horizontal spacing in world units (meters) per grid cell. Still the old
// hardcoded value: the grids are in degrees, so this stretches east-west.
// See "Real projection" in BACKLOG.md.
export const CELL_SIZE = 450;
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
    maxDepth: { value: 1 }, // meters, positive: the bottom of the colormap
    nodataValue: { value: 0 },
    hasNodata: { value: false },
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
        uniform float nodataValue;
        uniform bool hasNodata;
        varying vec2 vTerrainUv;

        vec3 terrainColor(float h) {
          if (hasNodata && abs(h - nodataValue) < 0.5) return vec3(1.0, 0.0, 0.0);
          if (h > 0.0) return vec3(0.0, 0.5, 0.0); // land: flat green for now
          // Shallow = 1, deep = 0, quantized to the 256 colormap entries.
          float t = 1.0 - min(abs(h) / maxDepth, 1.0);
          float index = clamp(floor(t * 255.0), 0.0, 255.0);
          return texture(colormap, vec2((index + 0.5) / 256.0, 0.5)).rgb;
        }`
      )
      .replace(
        "#include <color_fragment>",
        `vec4 terrainSample = texture(heightMap, vTerrainUv);
        diffuseColor.rgb = terrainColor(terrainSample.r);`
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
  const data = new Float32Array(256 * 4);
  COLORMAP.forEach(([r, g, b], i) => data.set([r, g, b, 1], i * 4));
  const texture = new THREE.DataTexture(data, 256, 1, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

// ---------------------------------------------------------------------------
// Per-grid data: the height/slope texture, the vertex grid, and stats.
// ---------------------------------------------------------------------------

// `heights`: Float32Array of ncols * nrows elevations in meters, row-major,
// row 0 = north (see load_data.js). `stride`: use every Nth cell as a vertex.
export function buildTerrain(header, heights, { stride = 1, exaggeration = DEFAULT_EXAGGERATION } = {}) {
  const { ncols: w, nrows: h, NODATA_value } = header;
  const stats = gridStats(heights);
  return {
    texture: createHeightTexture(w, h, heights),
    geometry: createGridGeometry(w, h, stride, stats, exaggeration),
    stats,
    nodata: Number.isFinite(NODATA_value) ? NODATA_value : null,
  };
}

function gridStats(heights) {
  let min = Infinity;
  let max = -Infinity;
  // Reproduces the original createBuffer.js computation exactly, bug and all,
  // so this change alters how terrain is drawn but not its colors. Any cell
  // below the running value replaces it, so it ends up as roughly the last
  // such cell scanned rather than the deepest; see BACKLOG.md.
  let legacyMaxDepth = 0;
  for (let i = 0; i < heights.length; i++) {
    const e = heights[i];
    if (e < min) min = e;
    if (e > max) max = e;
    if (!isNaN(e) && e < legacyMaxDepth) legacyMaxDepth = Math.abs(e);
  }
  return { min, max, maxDepth: legacyMaxDepth || 1 };
}

function createHeightTexture(w, h, heights) {
  const data = new Uint16Array(w * h * 4);
  const one = toHalf(1);
  for (let i = 0; i < h; i++) {
    const up = i > 0 ? -w : 0;
    const down = i < h - 1 ? w : 0;
    const dz = ((up ? 1 : 0) + (down ? 1 : 0)) * CELL_SIZE;
    for (let j = 0; j < w; j++) {
      const k = i * w + j;
      const left = j > 0 ? -1 : 0;
      const right = j < w - 1 ? 1 : 0;
      const dx = (right - left) * CELL_SIZE;
      // Central differences (one-sided at the edges).
      const gx = (heights[k + right] - heights[k + left]) / dx;
      const gz = (heights[k + down] - heights[k + up]) / dz;
      const p = k * 4;
      data[p] = toHalf(heights[k]);
      data[p + 1] = toHalf(gx);
      data[p + 2] = toHalf(gz);
      data[p + 3] = one;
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

function createGridGeometry(w, h, stride, stats, exaggeration) {
  const cols = Math.floor((w - 1) / stride) + 1;
  const rows = Math.floor((h - 1) / stride) + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const v = i * cols + j;
      positions[v * 3] = j * stride * CELL_SIZE;
      positions[v * 3 + 2] = i * stride * CELL_SIZE;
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
