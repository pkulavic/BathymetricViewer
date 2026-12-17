# Candidate places and data sources

> **Status (Dec 2026):** everything recommended below has been added, plus San
> Francisco Bay. The places are in `places.js`; how each is built is in
> `python_scripts/atlas.json`. Notes from building them:
> - **GMRT** works well by URL. Its land data has occasional corrupt clusters:
>   Papua's Bird's Head reached ~6,300 m and Seram ~5,400 m (real summits are
>   below about 3,000 m). Those were cropped out or refilled with `landMaxM`.
> - **Hunga:** the AUT GeoTIFFs have no embedded CRS. The `.tfw` coordinates
>   are UTM zone 1S (EPSG:32701), and zeros mean no data.
> - **BOEM:** NAD27 Transverse Mercator in US feet; empty cells are 0 or the
>   float32 minimum.
> - **SF Bay:** the USGS 1 m survey's download needs a USGS login, and NOAA's
>   old THREDDS server was down. **NOAA CUDEM** 1/9″ tiles (public S3 bucket,
>   listed via coast.noaa.gov) worked, and are seamless topo-bathymetry.

Research notes for growing the atlas, December 2026. Every place below can be
added with the existing pipeline (`python_scripts/asc_to_webp.py`). The main
practical questions are where the data comes from and how big the area is.

## What the pipeline can take today

- **Size:** a place should be up to about 6 million cells, roughly the size of
  California today. At GEBCO's 15 arc-second resolution (~460 m) that's about
  10° × 10°. Bigger areas need to be coarsened (30″ or 1′) or tiled, and
  tiling is a parked backlog item.
- **Input:** georeferenced grids in WGS 84 degrees. The converter reprojects
  them to meters. It reads ESRI ASCII today. Accepting GeoTIFF and NetCDF too
  is a small change, since rasterio already reads both, and most sources ship
  those formats.
- **High-resolution sources** (12–100 m) must be cropped to small areas, which
  suits close-up places. Examples: 60 km × 60 km at 30 m, or 25 km × 25 km at
  12 m.
- **Downloading from the cloud session:** none of the data hosts below are on
  this environment's network allowlist. Either you download a subset and add
  it to the repo, or you allow one host and I fetch areas by URL. The best
  single host to allow is **gmrt.org** (see below).

## Data sources

| Source | Coverage and resolution | Licence | How to get a subset |
|---|---|---|---|
| **GEBCO** (2026 grid is current; we use 2023) | Global, 15″ (~460 m). Plus a TID grid saying which cells are real soundings and which are estimated. | Public domain; attribution requested; must not imply GEBCO endorsement. | Download app at download.gebco.net: draw a box, choose NetCDF, GeoTIFF or ESRI ASCII. Interactive, not a simple URL. |
| **GMRT** (Lamont-Doherty) | Global. Real multibeam survey data where it exists, up to ~100 m, with GEBCO filling the gaps. Best where ships have surveyed: trenches, ridges, volcanoes. | CC BY 4.0 (credit: Ryan et al. 2009, *G³* 10, Q03014; data doi:10.1594/IEDA.100001) | GridServer: one URL per bounding box and resolution. Returns NetCDF, GeoTIFF or ESRI ASCII. Scriptable. |
| **ETOPO 2022** (NOAA) | Global, 15″, built largely on GEBCO with better coastal data. | US government, public | ERDDAP at coastwatch.pfeg.noaa.gov supports subsetting by URL. |
| **Geoscience Australia** | Great Barrier Reef at 30 m; also a 100 m version. | Not stated on data.gov.au; check GA's own terms. | 3.5 GB zip of four tiles. |
| **BOEM** (US) | Northern Gulf of Mexico at ~12 m (40 ft cells), from 3D seismic surveys. 1.4 billion cells. | Public domain (per NETL listing) | Direct download from BOEM. |
| **NIWA / Earth Sciences NZ** | New Zealand EEZ at 250 m. | One record says NIWA Open Data Licence BY-NC-SA, i.e. **non-commercial**. | Download page; NIWA merged into Earth Sciences NZ in July 2025, so links may have moved. |
| **EMODnet** | European seas at ~115 m. | Open | Web portal and services. |

Upgrading the existing places from GEBCO 2023 to GEBCO 2026 is a free win. So
is fetching GEBCO's TID grid for the same areas, which brief differentiator #4
("data confidence as a visual layer") needs.

## Places: Indonesia and Oceania

### 1. The Wallace Line: Bali, Lombok and the Sunda Shelf ★ recommended first
**Why it's great:** this is the most compelling story in the region. The
Sunda Shelf west of Bali is under about 120 m of water. At the last glacial
maximum, sea level was 120–135 m lower, so Java, Sumatra, Borneo and Bali were
one landmass ("Sundaland") joined to Asia. A deep channel, the Lombok Strait,
only 20–35 km wide, stayed open. That's why Asian animals stop at Bali and
Australian ones begin a few kilometers east: Wallace's line is visible in the
bathymetry.
**Viewer idea:** a "sea level" tool that raises and lowers a water surface.
Drop it 120 m and Sundaland appears while the Wallace Line stays flooded. This
is brief differentiator #3 (water as a rendered medium) with a story attached.
**Data:** GEBCO or ETOPO at 15″ is enough; the shelf and the strait are big
features.
**Area:** about 112–120°E, 10–2°S (~3.7M cells). Easy.

### 2. Tonga Trench, Horizon Deep and Hunga volcano ★
**Why:** Horizon Deep is the second-deepest point on Earth (~10,820 m) and the
deepest in the Southern Hemisphere. The same area holds Hunga
Tonga–Hunga Ha'apai, whose January 2022 eruption was one of the most violent
in the modern instrumental record; NIWA's survey afterwards found the caldera
floor about 700 m deeper than before.
**Data:** GEBCO/GMRT for the trench (GMRT likely sharper, since the trench has
been surveyed). For the volcano close-up: post-eruption multibeam GeoTIFFs
from May and October 2022 (AUT repository, Ribó & Cronin), and a 50 m grid
from RV Tangaroa's April–May 2022 survey (BODC).
**Area:** trench about 178–172°W, 27–15°S (~4M cells). Easy for the trench;
the volcano is a separate small high-res place. The 180° meridian is just
west of this box; the pipeline would need a small fix if a box crosses it.

### 3. Mariana Trench and Challenger Deep ★
**Why:** the deepest place on Earth, and the natural home for the brief's
"to-scale Everest in the trench" (differentiator #5). Published depths range
from about 10,925 to 11,035 m depending on method. NOAA's 2020 pressure-based
figure is 10,935 ± 6 m. Everest (8,849 m) would fit with about 2 km to spare.
**Data:** GMRT (heavily surveyed) or GEBCO.
**Area:** about 140–147°E, 9–16°N (~2.8M cells). Easy.

### 4. Banda Arc and Weber Deep
**Why:** the Banda Arc is a tightly curved (horseshoe) subduction zone. Inside
it lies Weber Deep, at 7,351 m the deepest point in the world's oceans that
isn't a trench. It's a forearc basin, thought to have opened when crust slid
away along the Banda Detachment fault.
**Data:** GEBCO. I found no public high-resolution multibeam of the deepest
part.
**Area:** about 124–134°E, 9–2°S (~4M cells). Easy.

### 5. Kawio Barat and the Sangihe Arc (north of Sulawesi)
**Why:** a hydrothermal submarine volcano rising about 3.8 km from the
seafloor, with vents and life at its summit ~1.9 km down. NOAA's Okeanos
Explorer mapped it in 2010 on the joint US–Indonesian INDEX-SATAL expedition,
so the place has video as well as bathymetry.
**Data:** GEBCO for context; the 2010 Okeanos multibeam is archived at NOAA
NCEI and would make a sharper close-up.
**Area:** about 123–128°E, 0–5°N. Easy with GEBCO.

### 6. Great Barrier Reef (close-up)
**Why:** reef structure at 30 m is spectacular and unlike anything else in the
atlas. You'd see individual reefs, channels, and drowned shorelines on the
shelf.
**Data:** Geoscience Australia, 30 m. Licence needs checking.
**Area:** must be cropped, e.g. a 60 × 60 km window (~4M cells), or the 100 m
version for a wider area. Medium effort, because of the 3.5 GB download and
cropping.

### 7. New Zealand and Zealandia
**Why:** New Zealand is the highest part of Zealandia, a mostly drowned
continent. The Hikurangi margin and Kaikōura Canyon are dramatic.
**Data:** GEBCO, or NIWA 250 m (non-commercial licence, so check it suits).
**Area:** Zealandia is far bigger than 10° × 10°; a regional view would need
coarsening (1′) or tiling. A canyon close-up is easy.

## Places elsewhere

- **Northern Gulf of Mexico (BOEM, ~12 m).** The source of the widely shared
  seafloor renders: salt domes, the Sigsbee Escarpment, mini-basins. Public
  domain and very high resolution; crop a window. A strong showcase for the
  rendering.
- **Strait of Gibraltar, the Zanclean flood.** A ~390 km erosion channel
  thought to have been cut when the Atlantic refilled the dried-out
  Mediterranean about 5.3 million years ago. The flood interpretation is
  debated. Data: EMODnet or GEBCO.
- **Monterey Canyon close-up.** Higher-resolution surveys exist (MBARI) and
  would complement the California regional view.

## Recommendation

1. Allow **gmrt.org** in the environment's network settings. Then I can fetch
   any bounding box at the best available resolution, with a clear CC BY
   licence, and no manual downloads.
2. Extend the converter to read GeoTIFF and NetCDF.
3. Add the **Wallace Line**, **Tonga Trench** and **Mariana Trench**.
   Together they cover the region you asked about, the deepest places on
   Earth, and two of the brief's differentiators (sea level / water, and
   scale anchoring).
4. Later, a high-resolution close-up: Gulf of Mexico (BOEM) or a Great
   Barrier Reef window.

## Sources

- GEBCO: [GEBCO_2025 Grid](https://www.gebco.net/data-products-gridded-bathymetry-data/gebco2025-grid), [release news](https://www.gebco.net/news/release-gebco2025-grid), [terms of use](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use), [download app](https://www.gebco.net/news/try-our-new-gebco-grid-download-app)
- GMRT: [GridServer](https://www.gmrt.org/services/GridServer/info), [terms of use](https://gmrt.org/about/terms_of_use.php)
- ETOPO 2022: [NCEI product page](https://www.ncei.noaa.gov/products/etopo-global-relief-model), [ERDDAP](https://coastwatch.pfeg.noaa.gov/erddap/griddap/ETOPO_2022_v1_15s.html)
- Wallace Line: [Wikipedia](https://en.wikipedia.org/wiki/Wallace_Line), [EarthDate](https://www.earthdate.org/episodes/mystery-of-the-wallace-line), [Islands Under the Sea (review)](https://researchgate.net/profile/Julien-Louys/publication/287798057_Islands_Under_the_Sea_A_Review_of_Early_Modern_Human_Dispersal_Routes_and_Migration_Hypotheses_Through_Wallacea/links/568079ab08aebccc4e07576c/Islands-Under-the-Sea-A-Review-of-Early-Modern-Human-Dispersal-Routes-and-Migration-Hypotheses-Through-Wallacea.pdf)
- Tonga: [Tonga Trench (Wikipedia)](https://en.wikipedia.org/wiki/Tonga_Trench), [BGS on deepest points](https://www.bgs.ac.uk/?p=72154), [NIWA eruption mapping](https://niwa.co.nz/hazards/mapping-tongan-eruption), [AUT Hunga bathymetry dataset](https://openrepository.aut.ac.nz/entities/dataset/7104c75e-cec4-4df1-822b-a889b985180b), [BODC record 7272](https://www.bodc.ac.uk/resources/inventories/edmed/report/7272/)
- Mariana: [NOAA Challenger Deep report](https://repository.library.noaa.gov/view/noaa/33477), [Oceanography 2021 implosion paper](https://tos.org/oceanography/article/implosion-in-the-challenger-deep-echo-sounding-with-the-shock-wave), [Challenger Deep (Wikipedia)](https://en.wikipedia.org/wiki/Challenger_Deep)
- Banda: [Weber Deep (Wikipedia)](https://en.wikipedia.org/wiki/Weber_Deep)
- Kawio Barat: [Smithsonian GVP](https://volcano.si.edu/volcano.cfm?vn=267090), [NOAA Ocean Explorer](https://oceanexplorer.noaa.gov/video_playlist/index-kawio-barat.html), [Triarso & Troa reprocessing](https://core.ac.uk/download/267081605.pdf)
- Great Barrier Reef: [GA 30 m depth model](https://researchdata.edu.au/high-resolution-depth-30-m/1881861), [GA project page](https://ga.gov.au/about/projects/marine/northern-australia-bathymetry)
- Gulf of Mexico: [BOEM deepwater bathymetry](https://www.boem.gov/Gulf-of-Mexico-Deepwater-Bathymetry/), [NETL EDX listing](https://edx.netl.doe.gov/dataset/northern-gulf-of-mexico-high-resolution-bathymetry)
- New Zealand: [NIWA bathymetry download](https://niwa.co.nz/our-science/oceans/bathymetry/download-the-data)
- Zanclean flood: [Wikipedia](https://en.wikipedia.org/wiki/Zanclean_flood), [Scientific Reports 2018](https://www.nature.com/articles/s41598-018-19446-3)
