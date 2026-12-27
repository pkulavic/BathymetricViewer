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
  files    Several files fetched side by side (e.g. a .tif and its .tfw world
           file); the first is the grid. Each is {"url", "name"}.
  tiles    Several GeoTIFF tiles ("urls") mosaicked over the bbox, averaged
           down to roughly half the final cell size while merging.

A place may also list "overlays": more sources (same schema) resampled onto
the finished grid and written over it wherever they have data, e.g. a 10 m
survey of a volcano's summit over a coarser regional base. "cellSizeM" fixes
the output cell size (still capped by maxCells).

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
from heightmap import DEFAULT_MAX_CELLS, fill_bad_cells, project, reproject_into, write_heightmap  # noqa: E402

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


def fetch(place, src=None):
    src = src or place["source"]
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
                # The grid plus any sidecars sharing its stem (.tfw, .aux.xml,
                # .prj), which may carry its georeference.
                stem = Path(src["zip"]).stem
                with zipfile.ZipFile(path) as z:
                    for name in z.namelist():
                        if Path(name).name.startswith(stem) and not name.endswith(".ovr"):
                            with z.open(name) as fin, open(RAW / Path(name).name, "wb") as fout:
                                while chunk := fin.read(1 << 20):
                                    fout.write(chunk)
            return member
        return path
    if kind == "tiles":
        return [download(u, RAW / place["id"] / Path(urllib.parse.urlparse(u).path).name) for u in src["urls"]]
    if kind == "files":
        paths = [download(f["url"], RAW / place["id"] / f["name"]) for f in src["files"]]
        return paths[0]
    if kind == "ncss":
        w, s, e, n = bbox
        url = src["url"].format(west=w, south=s, east=e, north=n, stride=src.get("stride", 1))
        return download(url, RAW / f"{place['id']}.nc")
    raise ValueError(f"unknown source type {kind}")


def read_cropped(path, place, src_opts=None):
    """Read the source, cropped to the place's bbox, as (array, transform, crs)."""
    import rasterio
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds

    src_opts = src_opts or place["source"]
    if isinstance(path, list):
        return read_mosaic(path, place, src_opts)
    with rasterio.open(path) as ds:
        crs = ds.crs or src_opts.get("crs", "EPSG:4326")
        bounds = transform_bounds("EPSG:4326", crs, *place["bbox"])
        window = from_bounds(*bounds, transform=ds.transform).round_offsets().round_lengths()
        window = window.intersection(rasterio.windows.Window(0, 0, ds.width, ds.height))
        band = src_opts.get("band", 1)
        # "decimate": average N x N source cells while reading. For very high
        # resolution sources whose window would otherwise be 100M+ cells.
        n = src_opts.get("decimate", 1)
        if n > 1:
            from rasterio.enums import Resampling

            shape = (int(window.height // n), int(window.width // n))
            data = ds.read(band, window=window, out_shape=shape, resampling=Resampling.average,
                           masked=True).filled(np.nan).astype(np.float64)
            transform = ds.window_transform(window) * rasterio.Affine.scale(window.width / shape[1], window.height / shape[0])
        else:
            data = ds.read(band, window=window).astype(np.float64)
            transform = ds.window_transform(window)
        if ds.nodata is not None:
            data[data == ds.nodata] = np.nan
    for v in src_opts.get("nodataValues", []):
        data[data == v] = np.nan
    # "validRange": [lo, hi] in source units; anything outside is NODATA (e.g.
    # a float32-minimum fill value that isn't declared as nodata).
    if "validRange" in src_opts:
        lo, hi = src_opts["validRange"]
        data[(data < lo) | (data > hi)] = np.nan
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


def read_mosaic(paths, place, src_opts):
    """Mosaic tiles over the bbox, averaging to ~half the final cell size."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.merge import merge
    from rasterio.warp import transform_bounds

    datasets = [rasterio.open(p) for p in paths]
    try:
        crs = datasets[0].crs
        bounds = transform_bounds("EPSG:4326", crs, *place["bbox"])
        cell_m = approx_cell_m(place["bbox"], place.get("maxCells", DEFAULT_MAX_CELLS)) / 2
        res_deg = cell_m / 111_000 if crs.is_geographic else cell_m
        data, transform = merge(datasets, bounds=bounds, res=res_deg, nodata=np.nan,
                                dtype="float64", resampling=Resampling.average)
    finally:
        for ds in datasets:
            ds.close()
    data = data[0]
    data *= src_opts.get("zScale", 1)
    if "validRange" in src_opts:
        lo, hi = src_opts["validRange"]
        data[(data < lo) | (data > hi)] = np.nan
    return data, transform, crs


def build(place):
    print(f"{place['id']}:")
    path = fetch(place)
    data, transform, crs = read_cropped(path, place)
    grid, info = project(
        data, transform, crs, max_cells=place.get("maxCells", DEFAULT_MAX_CELLS), pixel=place.get("cellSizeM")
    )
    for overlay in place.get("overlays", []):
        o_data, o_transform, o_crs = read_cropped(fetch(place, overlay), place, overlay)
        grid, covered = reproject_into(grid, info, o_data, o_transform, o_crs)
        print(f"  overlay {overlay.get('label', overlay['type'])}: {covered} cells")
    info["source"] = {k: v for k, v in place["source"].items() if k not in ("nodataValues",)}
    if place.get("overlays"):
        info["overlays"] = [o.get("label", o["type"]) for o in place["overlays"]]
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
