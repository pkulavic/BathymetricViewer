"""Convert ESRI ASCII grids to the compact heightmap format the viewer loads.

    python3 python_scripts/asc_to_webp.py data/hawaii.asc [data/other.asc ...]

Grids with a geographic georeference (GEBCO: WGS 84 lon/lat, 15 arc-second
cells) are first reprojected to a Transverse Mercator grid centred on the
region, with square cells in meters. Without this a degree grid can't be drawn
true to shape: a degree of longitude shrinks with latitude, so treating cells
as square stretched California east-west by 13-32%. Transverse Mercator is
conformal, so local scale is the same in x and y (one cell size works for
both) and slopes keep their direction; over regions of this size its scale
error is under 0.3%. The projection is done by GDAL via rasterio, not by hand.

Grids with no georeference (Pioneer) are converted as they are.

For each data/<name>.asc this writes:

  data/<name>.webp  Lossless WebP. Each pixel is one grid cell (row 0 = north),
                    holding the elevation in whole meters as
                    u = elevation + 32768 (uint16), with R = high byte,
                    G = low byte, B = 0.
  data/<name>.json  Grid size, cell size in meters, NODATA, the projection,
                    the source georeference, the encoding, and a checksum. The
                    browser uses the checksum to detect an inexact decode and
                    fall back to .asc.

Elevations are rounded to whole meters.

Needs the packages in python_scripts/requirements.txt.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image

OFFSET = 32768
NODATA_OUT = -32767  # NODATA in the output grid


def read_asc(path):
    header = {}
    with open(path) as f:
        for _ in range(6):
            parts = f.readline().split()
            # Pioneer's georeference fields are blank: keep them as None.
            header[parts[0]] = float(parts[1]) if len(parts) > 1 else None
    data = np.loadtxt(path, skiprows=6, dtype=np.float64, ndmin=2)
    ncols, nrows = int(header["ncols"]), int(header["nrows"])
    if data.shape != (nrows, ncols):
        raise ValueError(f"{path}: header says {nrows}x{ncols}, data is {data.shape}")
    return header, data


def is_geographic(header):
    return all(header.get(k) is not None for k in ("xllcorner", "yllcorner", "cellsize")) and header["cellsize"] < 1


def project(header, data):
    """Reproject a WGS 84 lon/lat grid to Transverse Mercator centred on it."""
    from pyproj import Geod
    from rasterio.crs import CRS
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, calculate_default_transform, reproject

    nrows, ncols = data.shape
    cell = header["cellsize"]
    west, south = header["xllcorner"], header["yllcorner"]
    east, north = west + ncols * cell, south + nrows * cell
    lon0, lat0 = (west + east) / 2, (south + north) / 2

    # Output cell: the geometric mean of the source cell's true width and
    # height at the centre, so the output has about as many cells as the input.
    geod = Geod(ellps="WGS84")
    cell_w = geod.inv(lon0, lat0, lon0 + cell, lat0)[2]
    cell_h = geod.inv(lon0, lat0, lon0, lat0 + cell)[2]
    pixel = round(math.sqrt(cell_w * cell_h))

    src_crs = CRS.from_epsg(4326)
    proj4 = f"+proj=tmerc +lat_0={lat0:.6f} +lon_0={lon0:.6f} +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs"
    dst_crs = CRS.from_proj4(proj4)
    src_transform = from_origin(west, north, cell, cell)
    src_nodata = header.get("NODATA_value")
    transform, width, height = calculate_default_transform(
        src_crs, dst_crs, ncols, nrows, west, south, east, north, resolution=pixel
    )
    out = np.full((height, width), NODATA_OUT, dtype=np.float64)
    reproject(
        source=data,
        destination=out,
        src_transform=src_transform,
        src_crs=src_crs,
        src_nodata=src_nodata,
        dst_transform=transform,
        dst_crs=dst_crs,
        dst_nodata=NODATA_OUT,
        resampling=Resampling.bilinear,
    )
    info = {
        "projection": proj4,
        "cellSizeM": pixel,
        # Projected coordinates (m) of the top-left corner of the top-left
        # cell; x grows east by cellSizeM per column, y falls south per row.
        "originM": {"x": round(transform.c, 3), "y": round(transform.f, 3)},
        "sourceCellSizeM": {"eastWest": round(cell_w, 1), "northSouth": round(cell_h, 1)},
        "sourceGrid": {
            "crs": "EPSG:4326",
            "bboxDeg": {"west": west, "south": south, "east": east, "north": north},
            "cellSizeDeg": cell,
            "ncols": ncols,
            "nrows": nrows,
        },
    }
    return out, info


def encode(meters):
    if meters.min() < -OFFSET or meters.max() > OFFSET - 1:
        raise ValueError("elevations do not fit in int16")
    u = (meters.astype(np.int32) + OFFSET).astype(np.uint16)
    rgb = np.zeros(u.shape + (3,), np.uint8)
    rgb[..., 0] = u >> 8
    rgb[..., 1] = u & 0xFF
    return u, rgb


def convert(asc_path):
    asc_path = Path(asc_path)
    header, data = read_asc(asc_path)

    if is_geographic(header):
        grid, info = project(header, data)
        nodata = NODATA_OUT
    else:
        grid = data
        nodata = header["NODATA_value"]
        info = {
            "projection": None,
            "cellSizeM": None,
            "note": "No georeference in the source; drawn with an assumed cell size.",
        }

    meters = np.round(grid)
    u, rgb = encode(meters)

    webp_path = asc_path.with_suffix(".webp")
    Image.fromarray(rgb, "RGB").save(webp_path, "WEBP", lossless=True, quality=100, method=6, exact=True)

    # Round-trip check: never ship a file that doesn't decode to what we meant.
    back = np.asarray(Image.open(webp_path).convert("RGB"))
    decoded = (back[..., 0].astype(np.uint32) << 8) | back[..., 1]
    if not np.array_equal(decoded, u):
        raise RuntimeError(f"{webp_path}: lossless round trip failed")

    nrows, ncols = meters.shape
    valid = meters != (nodata if nodata is not None else np.nan)
    meta = {
        "source": asc_path.name,
        "ncols": ncols,
        "nrows": nrows,
        **info,
        "NODATA_value": None if nodata is None else float(round(nodata)),
        "encoding": "elevation_m = (R << 8 | G) - 32768; row 0 is north",
        # Sum of the uint16 values. Exact in a JS double (max ~5e11 here).
        "checksum": int(u.sum(dtype=np.uint64)),
    }
    json_path = asc_path.with_suffix(".json")
    json_path.write_text(json.dumps(meta, indent=2) + "\n")

    size = f"{webp_path.stat().st_size / 1e6:.2f} MB"
    cells = f"{nrows}x{ncols}" + (f" @ {meta['cellSizeM']} m" if meta["cellSizeM"] else "")
    print(
        f"{asc_path} -> {webp_path.name} ({size}), {json_path.name}; {cells}; "
        f"{meters[valid].min():.0f} m to {meters[valid].max():.0f} m; "
        f"{(~valid).sum()} NODATA cells"
    )


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for p in sys.argv[1:]:
        convert(p)
