"""Fetch and build atlas places from online sources.

    python3 python_scripts/build_atlas.py              # every place in atlas.json
    python3 python_scripts/build_atlas.py tonga sfbay   # just these

For each place in python_scripts/atlas.json: download the source grid into
data/raw/ (gitignored; reused if already there), crop it to the place's
bounding box, convert units, reproject and write data/<id>.webp + .json
(see heightmap.py).

Source types:
  gmrt     GMRT GridServer (gmrt.org): any bounding box, CC BY 4.0. Requests
           a resolution close to the final cell size so downloads stay small.
  geotiff  A GeoTIFF (or anything GDAL reads) by URL; set "zip" to the member
           name if it's inside a zip archive.
  ncss     A NetCDF Subset Service (THREDDS) URL template returning NetCDF.

Needs the packages in python_scripts/requirements.txt.
"""
import json
import math
import sys
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from heightmap import DEFAULT_MAX_CELLS, fill_bad_cells, project, write_heightmap  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
ATLAS = Path(__file__).resolve().parent / "atlas.json"
GMRT_URL = "https://www.gmrt.org/services/GridServer"


def download(url, dest):
    if dest.exists() and dest.stat().st_size > 0:
        print(f"  cached {dest.name}")
        return dest
    print(f"  fetching {url}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "bathymetric-viewer-atlas-builder"})
    with urllib.request.urlopen(req, timeout=600) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.rename(dest)
    print(f"  got {dest.stat().st_size / 1e6:.1f} MB")
    return dest


def approx_cell_m(bbox, max_cells):
    """Cell size (m) at which the bbox holds max_cells cells."""
    w, s, e, n = bbox
    lat = math.radians((s + n) / 2)
    width = (e - w) * 111_320 * math.cos(lat)
    height = (n - s) * 110_900
    return math.sqrt(width * height / max_cells)


def fetch(place):
    src = place["source"]
    kind = src["type"]
    bbox = place["bbox"]
    if kind == "gmrt":
        w, s, e, n = bbox
        target = max(src.get("minResolutionM", 100), approx_cell_m(bbox, place.get("maxCells", DEFAULT_MAX_CELLS)))
        query = {"west": w, "south": s, "east": e, "north": n, "layer": "topo", "format": "geotiff",
                 "mresolution": round(target * 0.9)}
        return download(f"{GMRT_URL}?{urllib.parse.urlencode(query)}", RAW / f"{place['id']}.gmrt.tif")
    if kind == "geotiff":
        name = Path(urllib.parse.urlparse(src["url"]).path).name
        path = download(src["url"], RAW / name)
        if src.get("zip"):
            member = RAW / Path(src["zip"]).name
            if not member.exists():
                with zipfile.ZipFile(path) as z, z.open(src["zip"]) as fin, open(member, "wb") as fout:
                    while chunk := fin.read(1 << 20):
                        fout.write(chunk)
            return member
        return path
    if kind == "ncss":
        w, s, e, n = bbox
        url = src["url"].format(west=w, south=s, east=e, north=n, stride=src.get("stride", 1))
        return download(url, RAW / f"{place['id']}.nc")
    raise ValueError(f"unknown source type {kind}")


def read_cropped(path, place):
    """Read the source, cropped to the place's bbox, as (array, transform, crs)."""
    import rasterio
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds

    src_opts = place["source"]
    with rasterio.open(path) as ds:
        crs = ds.crs or src_opts.get("crs", "EPSG:4326")
        bounds = transform_bounds("EPSG:4326", crs, *place["bbox"])
        window = from_bounds(*bounds, transform=ds.transform).round_offsets().round_lengths()
        window = window.intersection(rasterio.windows.Window(0, 0, ds.width, ds.height))
        band = src_opts.get("band", 1)
        data = ds.read(band, window=window).astype(np.float64)
        if ds.nodata is not None:
            data[data == ds.nodata] = np.nan
        transform = ds.window_transform(window)
    for v in src_opts.get("nodataValues", []):
        data[data == v] = np.nan
    data *= src_opts.get("zScale", 1)  # e.g. feet -> meters, or positive-down -> negative
    # Some sources have clusters of corrupt land values (GMRT puts ~5,400 m
    # peaks on Seram, whose real summit is ~3,030 m). With "landMaxM" set,
    # cells above it are refilled from their surroundings.
    if place.get("landMaxM") is not None:
        bad = data > place["landMaxM"]
        if bad.any():
            print(f"  refilling {int(bad.sum())} cells above {place['landMaxM']} m")
            data = fill_bad_cells(data, bad)
    return data, transform, crs


def build(place):
    print(f"{place['id']}:")
    path = fetch(place)
    data, transform, crs = read_cropped(path, place)
    grid, info = project(data, transform, crs, max_cells=place.get("maxCells", DEFAULT_MAX_CELLS))
    info["source"] = {k: v for k, v in place["source"].items() if k not in ("nodataValues",)}
    info["credit"] = place.get("credit")
    write_heightmap(grid, ROOT / "data" / place["id"], info)


if __name__ == "__main__":
    places = json.loads(ATLAS.read_text())["places"]
    wanted = set(sys.argv[1:])
    unknown = wanted - {p["id"] for p in places}
    if unknown:
        sys.exit(f"not in atlas.json: {', '.join(sorted(unknown))}")
    for place in places:
        if not wanted or place["id"] in wanted:
            build(place)
