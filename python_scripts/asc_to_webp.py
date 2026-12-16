"""Convert ESRI ASCII grids to the compact heightmap format the viewer loads.

    python3 python_scripts/asc_to_webp.py data/hawaii.asc [data/other.asc ...]

For each data/<name>.asc this writes:

  data/<name>.webp  Lossless WebP. Each pixel is one grid cell (row 0 = north),
                    holding the elevation in whole meters as
                    u = elevation + 32768 (uint16), with R = high byte,
                    G = low byte, B = 0.
  data/<name>.json  The grid header (ncols, nrows, NODATA_value, georeference)
                    plus the encoding and a checksum. The browser uses the
                    checksum to detect an inexact decode and fall back to .asc.

Elevations are rounded to whole meters. The GEBCO grids are integers already;
Pioneer has sub-meter decimals, which this drops.

Needs numpy and Pillow (built with WebP support).
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

OFFSET = 32768


def read_asc(path):
    header = {}
    with open(path) as f:
        for _ in range(6):
            parts = f.readline().split()
            key = parts[0]
            # Pioneer's georeference fields are blank: keep them as None.
            header[key] = float(parts[1]) if len(parts) > 1 else None
    data = np.loadtxt(path, skiprows=6, dtype=np.float64, ndmin=2)
    ncols, nrows = int(header["ncols"]), int(header["nrows"])
    if data.shape != (nrows, ncols):
        raise ValueError(f"{path}: header says {nrows}x{ncols}, data is {data.shape}")
    return header, data


def encode(data):
    meters = np.round(data)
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
    u, rgb = encode(data)

    webp_path = asc_path.with_suffix(".webp")
    Image.fromarray(rgb, "RGB").save(webp_path, "WEBP", lossless=True, quality=100, method=6, exact=True)

    # Round-trip check: never ship a file that doesn't decode to what we meant.
    back = np.asarray(Image.open(webp_path).convert("RGB"))
    decoded = (back[..., 0].astype(np.uint32) << 8) | back[..., 1]
    if not np.array_equal(decoded, u):
        raise RuntimeError(f"{webp_path}: lossless round trip failed")

    nodata = header["NODATA_value"]
    meta = {
        "source": asc_path.name,
        "ncols": int(header["ncols"]),
        "nrows": int(header["nrows"]),
        "xllcorner": header["xllcorner"],
        "yllcorner": header["yllcorner"],
        "cellsize": header["cellsize"],
        "NODATA_value": None if nodata is None else float(round(nodata)),
        "encoding": "elevation_m = (R << 8 | G) - 32768; row 0 is north",
        # Sum of the uint16 values. Exact in a JS double (max ~4e11 here).
        "checksum": int(u.sum(dtype=np.uint64)),
    }
    json_path = asc_path.with_suffix(".json")
    json_path.write_text(json.dumps(meta, indent=2) + "\n")

    print(
        f"{asc_path} -> {webp_path} ({webp_path.stat().st_size / 1e6:.2f} MB), {json_path.name}; "
        f"{meta['nrows']}x{meta['ncols']}, {meters_range(data)}"
    )


def meters_range(data):
    return f"{data.min():.0f} m to {data.max():.0f} m"


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for p in sys.argv[1:]:
        convert(p)
