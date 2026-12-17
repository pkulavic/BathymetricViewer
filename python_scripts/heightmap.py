"""Core of the data pipeline: grid in, viewer heightmap out.

Takes any georeferenced elevation grid (array + affine transform + CRS),
reprojects it to a Transverse Mercator grid centred on the area with square
cells in meters, and writes:

  <out>.webp  Lossless WebP, one pixel per cell (row 0 = north), elevation in
              whole meters as u = elevation + 32768 split into R (high byte)
              and G (low byte).
  <out>.json  Grid size, cell size, origin, projection, NODATA, source info
              and a checksum the browser uses to verify the decode.

Why Transverse Mercator: it's conformal, so local scale is the same in x and
y (the viewer uses one cell size for both) and slopes keep their direction.
Over areas up to ~15 degrees across its scale error is well under 1%. The
projection is done by GDAL via rasterio, not by hand.

Used by asc_to_webp.py (local .asc files) and build_atlas.py (atlas.json).
"""
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

OFFSET = 32768
NODATA_OUT = -32767
DEFAULT_MAX_CELLS = 6_000_000  # what the viewer comfortably renders on a phone


def project(data, src_transform, src_crs, src_nodata=None, max_cells=DEFAULT_MAX_CELLS, center=None, pixel=None):
    """Reproject `data` to Transverse Mercator. Returns (grid, info).

    The cell size starts at `pixel` if given, else at the source's own
    resolution at the centre (the geometric mean of its true width and height
    there), and is coarsened only if the result would exceed `max_cells`.
    """
    requested_pixel = pixel
    from pyproj import Geod, Transformer
    from rasterio.crs import CRS
    from rasterio.transform import array_bounds
    from rasterio.warp import Resampling, calculate_default_transform, reproject, transform_bounds

    src_crs = CRS.from_user_input(src_crs)
    nrows, ncols = data.shape
    west, south, east, north = transform_bounds(src_crs, "EPSG:4326", *array_bounds(nrows, ncols, src_transform))
    lon0, lat0 = center if center else ((west + east) / 2, (south + north) / 2)

    # True size of one source cell at the centre, in meters.
    to_ll = Transformer.from_crs(src_crs, "EPSG:4326", always_xy=True)
    col, row = ncols / 2, nrows / 2
    x0, y0 = src_transform * (col, row)
    x1, y1 = src_transform * (col + 1, row)
    x2, y2 = src_transform * (col, row + 1)
    geod = Geod(ellps="WGS84")
    (lo0, la0), (lo1, la1), (lo2, la2) = to_ll.transform(x0, y0), to_ll.transform(x1, y1), to_ll.transform(x2, y2)
    cell_w = geod.inv(lo0, la0, lo1, la1)[2]
    cell_h = geod.inv(lo0, la0, lo2, la2)[2]
    pixel = requested_pixel or math.sqrt(cell_w * cell_h)

    proj4 = f"+proj=tmerc +lat_0={lat0:.6f} +lon_0={lon0:.6f} +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs"
    dst_crs = CRS.from_proj4(proj4)
    bounds = array_bounds(nrows, ncols, src_transform)  # (west, south, east, north) in source units
    left, bottom, right, top = bounds[0], bounds[1], bounds[2], bounds[3]

    # Coarsen if needed to stay within the cell budget.
    while True:
        pixel = round(pixel)
        transform, width, height = calculate_default_transform(
            src_crs, dst_crs, ncols, nrows, left, bottom, right, top, resolution=pixel
        )
        if width * height <= max_cells:
            break
        # Always grow by at least 1 m: rounding a smaller step would land back
        # on the same whole-meter size and loop forever.
        pixel = max(math.ceil(pixel * math.sqrt(width * height / max_cells)), pixel + 1)

    src = np.where(np.isnan(data), np.nan, data).astype(np.float64)
    out = np.full((height, width), np.nan, dtype=np.float64)
    reproject(
        source=src,
        destination=out,
        src_transform=src_transform,
        src_crs=src_crs,
        src_nodata=np.nan if src_nodata is None else src_nodata,
        dst_transform=transform,
        dst_crs=dst_crs,
        dst_nodata=np.nan,
        resampling=Resampling.bilinear,
    )
    info = {
        "projection": proj4,
        "cellSizeM": pixel,
        # Projected coordinates (m) of the top-left corner of the top-left
        # cell; x grows east by cellSizeM per column, y falls south per row.
        "originM": {"x": round(transform.c, 3), "y": round(transform.f, 3)},
        "sourceCellSizeM": {"eastWest": round(cell_w, 1), "northSouth": round(cell_h, 1)},
        "bboxDeg": {"west": west, "south": south, "east": east, "north": north},
    }
    return out, info


def reproject_into(grid, info, data, src_transform, src_crs, src_nodata=None):
    """Resample another source onto an existing projected grid (from
    `project`) and overwrite `grid` wherever that source has data. Used to lay
    a high-resolution survey over a coarser base."""
    from rasterio.crs import CRS
    from rasterio.transform import Affine
    from rasterio.warp import Resampling, reproject

    cell = info["cellSizeM"]
    dst_transform = Affine(cell, 0, info["originM"]["x"], 0, -cell, info["originM"]["y"])
    layer = np.full(grid.shape, np.nan, dtype=np.float64)
    reproject(
        source=data.astype(np.float64),
        destination=layer,
        src_transform=src_transform,
        src_crs=CRS.from_user_input(src_crs),
        src_nodata=np.nan if src_nodata is None else src_nodata,
        dst_transform=dst_transform,
        dst_crs=CRS.from_proj4(info["projection"]),
        dst_nodata=np.nan,
        resampling=Resampling.bilinear,
    )
    covered = ~np.isnan(layer)
    out = grid.copy()
    out[covered] = layer[covered]
    return out, int(covered.sum())


def fill_bad_cells(data, bad, max_iter=500):
    """Replace cells flagged `bad` by repeatedly averaging their good 3x3
    neighbours, growing inward from the edges of each bad patch. For small
    clusters of corrupt values (a few hundred cells), not large gaps."""
    data = data.copy()
    data[bad] = np.nan
    todo = bad.copy()
    for _ in range(max_iter):
        if not todo.any():
            break
        padded = np.pad(data, 1, constant_values=np.nan)
        stack = np.stack([padded[1 + di : padded.shape[0] - 1 + di, 1 + dj : padded.shape[1] - 1 + dj]
                          for di in (-1, 0, 1) for dj in (-1, 0, 1) if di or dj])
        counts = np.sum(~np.isnan(stack), axis=0)
        means = np.nansum(stack, axis=0) / np.maximum(counts, 1)
        ready = todo & (counts > 0)
        data[ready] = means[ready]
        todo &= ~ready
    return data


def write_heightmap(grid, out_base, meta, nodata=NODATA_OUT):
    """Write <out_base>.webp and .json. NaN cells become NODATA."""
    out_base = Path(out_base)
    meters = np.round(grid)
    missing = np.isnan(meters)
    meters[missing] = nodata
    if meters.min() < -OFFSET or meters.max() > OFFSET - 1:
        raise ValueError("elevations do not fit in int16")
    u = (meters.astype(np.int32) + OFFSET).astype(np.uint16)
    rgb = np.zeros(u.shape + (3,), np.uint8)
    rgb[..., 0] = u >> 8
    rgb[..., 1] = u & 0xFF

    webp_path = out_base.with_suffix(".webp")
    Image.fromarray(rgb, "RGB").save(webp_path, "WEBP", lossless=True, quality=100, method=6, exact=True)

    # Round-trip check: never ship a file that doesn't decode to what we meant.
    back = np.asarray(Image.open(webp_path).convert("RGB"))
    decoded = (back[..., 0].astype(np.uint32) << 8) | back[..., 1]
    if not np.array_equal(decoded, u):
        raise RuntimeError(f"{webp_path}: lossless round trip failed")

    nrows, ncols = meters.shape
    valid = meters != nodata
    full = {
        **meta,
        "ncols": ncols,
        "nrows": nrows,
        "NODATA_value": None if nodata is None else float(nodata),
        "encoding": "elevation_m = (R << 8 | G) - 32768; row 0 is north",
        # Sum of the uint16 values. Exact in a JS double.
        "checksum": int(u.sum(dtype=np.uint64)),
    }
    json_path = out_base.with_suffix(".json")
    json_path.write_text(json.dumps(full, indent=2) + "\n")

    cell = f" @ {full['cellSizeM']} m" if full.get("cellSizeM") else ""
    print(
        f"{webp_path} ({webp_path.stat().st_size / 1e6:.2f} MB): {nrows}x{ncols}{cell}, "
        f"{meters[valid].min():.0f} to {meters[valid].max():.0f} m, {(~valid).sum()} NODATA cells"
    )
    return full
