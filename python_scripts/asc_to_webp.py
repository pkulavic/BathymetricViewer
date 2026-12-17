"""Convert local ESRI ASCII grids to viewer heightmaps.

    python3 python_scripts/asc_to_webp.py data/hawaii.asc [data/other.asc ...]

Writes data/<name>.webp + data/<name>.json next to each input (format: see
heightmap.py). Georeferenced grids (WGS 84 degrees) are reprojected to
Transverse Mercator; grids without a georeference (Pioneer) are written as
they are and drawn with an assumed cell size.

For places fetched from online sources, use build_atlas.py instead.
Needs the packages in python_scripts/requirements.txt.
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from heightmap import project, write_heightmap  # noqa: E402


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


def convert(asc_path):
    from rasterio.transform import from_origin

    asc_path = Path(asc_path)
    header, data = read_asc(asc_path)
    nodata = header.get("NODATA_value")
    if nodata is not None:
        data = np.where(data == nodata, np.nan, data)

    georeferenced = all(header.get(k) is not None for k in ("xllcorner", "yllcorner", "cellsize"))
    if georeferenced and header["cellsize"] < 1:
        cell = header["cellsize"]
        north = header["yllcorner"] + data.shape[0] * cell
        grid, info = project(data, from_origin(header["xllcorner"], north, cell, cell), "EPSG:4326")
        info["source"] = {"file": asc_path.name, "crs": "EPSG:4326", "cellSizeDeg": cell}
    else:
        grid = data
        info = {
            "projection": None,
            "cellSizeM": None,
            "note": "No georeference in the source; drawn with an assumed cell size.",
            "source": {"file": asc_path.name},
        }
    write_heightmap(grid, asc_path.with_suffix(""), info)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for p in sys.argv[1:]:
        convert(p)
