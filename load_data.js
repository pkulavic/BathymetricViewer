// Grid loading. Every loader returns { header, heights }:
//   header  — ncols, nrows, NODATA_value, and cellSizeX / cellSizeZ: the true
//             east-west and north-south size of a cell in meters
//   heights — Float32Array of ncols * nrows elevations in meters, row-major,
//             row 0 = north
//
// Pass an AbortSignal to cancel a download that is no longer wanted. Loaders
// throw on failure; the caller decides how to show it.

// Load data/<name>.webp + data/<name>.json (written by
// python_scripts/asc_to_webp.py). ~2.3x smaller on the wire than the
// Brotli-compressed .asc, and no text parsing. If the browser can't decode the
// image exactly (checksum mismatch, or no WebP support), fall back to .asc.
export async function loadGrid(basePath, { signal } = {}) {
  try {
    return await loadHeightmapWebP(basePath, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn(`${basePath}.webp unusable (${error.message}); falling back to .asc`);
    return loadESRIASCII(`${basePath}.asc`, { signal });
  }
}

const OFFSET = 32768;

// For grids with no usable georeference: the cell size the viewer always
// assumed before grids were projected.
const ASSUMED_CELL_M = 450;

// The .asc files are the unprojected sources (WGS 84 degrees). As a fallback
// they're drawn with each cell's true size at the grid's centre latitude: not
// a real projection, but within a few percent over these regions instead of
// up to 32% off.
function cellSizeFromDegrees(header) {
  const { cellsize, yllcorner, nrows } = header;
  if (!(cellsize > 0 && cellsize < 1 && Number.isFinite(yllcorner))) {
    return { cellSizeX: ASSUMED_CELL_M, cellSizeZ: ASSUMED_CELL_M };
  }
  const lat = ((yllcorner + (nrows * cellsize) / 2) * Math.PI) / 180;
  // Meters per degree on the WGS 84 ellipsoid (standard series expansions).
  const mPerDegLat = 111132.92 - 559.82 * Math.cos(2 * lat) + 1.175 * Math.cos(4 * lat);
  const mPerDegLon = 111412.84 * Math.cos(lat) - 93.5 * Math.cos(3 * lat);
  return { cellSizeX: cellsize * mPerDegLon, cellSizeZ: cellsize * mPerDegLat };
}

async function loadHeightmapWebP(basePath, { signal }) {
  const meta = await (await fetchOk(`${basePath}.json`, signal)).json();
  // The checksum in the URL makes the image content-addressed: the .webp is
  // cached for a year (netlify.toml), so a regenerated grid must arrive under
  // a new URL or browsers would keep the old one, fail the checksum, and fall
  // back to the slow .asc until it expired.
  const blob = await (await fetchOk(`${basePath}.webp?v=${meta.checksum}`, signal)).blob();

  // 'none' on both: the pixels are data, not colors. Any color management or
  // premultiplication would corrupt the elevations.
  const bitmap = await createImageBitmap(blob, {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const { width, height } = bitmap;
  if (width !== meta.ncols || height !== meta.nrows) {
    throw new Error(`image is ${width}x${height}, header says ${meta.ncols}x${meta.nrows}`);
  }

  const canvas =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const px = ctx.getImageData(0, 0, width, height).data;

  const heights = new Float32Array(width * height);
  let checksum = 0;
  for (let i = 0, p = 0; i < heights.length; i++, p += 4) {
    const u = (px[p] << 8) | px[p + 1];
    checksum += u;
    heights[i] = u - OFFSET;
  }
  if (checksum !== meta.checksum) {
    throw new Error(`checksum mismatch (decoded ${checksum}, expected ${meta.checksum})`);
  }

  return {
    header: {
      ncols: meta.ncols,
      nrows: meta.nrows,
      NODATA_value: meta.NODATA_value,
      // Projected grids have square cells of known size. Ungeoreferenced ones
      // (Pioneer) get the assumed default.
      cellSizeX: meta.cellSizeM ?? ASSUMED_CELL_M,
      cellSizeZ: meta.cellSizeM ?? ASSUMED_CELL_M,
    },
    heights,
  };
}

async function fetchOk(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} fetching ${url}`);
  }
  return response;
}

export async function loadESRIASCII(url, { signal } = {}) {
  const text = await (await fetchOk(url, signal)).text();
  const lines = text.split('\n');

  // Without this, a 404's HTML body parses into a header of all-NaN and
  // renders as garbage geometry instead of surfacing the failure.
  const header = {};
  for (let i = 0; i < 6; i++) {
    const [key, value] = lines[i].trim().split(/\s+/);
    header[key] = parseFloat(value);
  }
  if (!Number.isFinite(header.ncols) || !Number.isFinite(header.nrows)) {
    throw new Error(`${url} is not an ESRI ASCII grid (bad header)`);
  }

  // ESRI ASCII data rows are conventionally written with a leading space, so
  // an untrimmed split yields an empty first token. Trimming handles that
  // without the previous unconditional shift(), which silently dropped the
  // first real column on any file written without the leading space.
  const heights = new Float32Array(header.ncols * header.nrows);
  let row = 0;
  for (let i = 6; i < lines.length && row < header.nrows; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const values = line.split(/\s+/);
    for (let j = 0; j < header.ncols; j++) heights[row * header.ncols + j] = Number(values[j]);
    row++;
  }

  if (row !== header.nrows) {
    console.warn(`${url}: header declares ${header.nrows} rows, parsed ${row}`);
  }

  Object.assign(header, cellSizeFromDegrees(header));
  return { header, heights };
}
