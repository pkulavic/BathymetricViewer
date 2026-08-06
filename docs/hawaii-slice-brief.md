# Session brief: the Hawaii vertical slice

Paste the "Prompt" section below into a new Claude Code session in this repo.
Everything after it is supporting detail that session can read as needed.

---

## Prompt

I'm rebuilding the rendering pipeline of my bathymetric viewer, starting with a
single region (Hawaii) as an end-to-end vertical slice. Read
`docs/hawaii-slice-brief.md` for full context, then help me build it.

The short version: the app currently parses a 10 MB ESRI ASCII grid on the main
thread and bakes position, color, and vertical exaggeration into a CPU-built
BufferGeometry. I want to invert that — geometry becomes a thin quantized
heightfield, and everything expressive (exaggeration, colormap, lighting)
becomes a GPU-side uniform I can change at 60 fps.

Start with Phase 0 (the golden-image harness). Don't skip it — verifying this
project means looking at images, and I want that automated before we start
changing how pixels get made.

Work through the phases in order. Show me the render at the end of each one.

---

## What this project is

An atlas of extraordinary places on the seafloor, rendered better than anyone
else renders them, that you can move through. Not a general-purpose GIS viewer.

The wedge: accurate bathymetry data is ugly (NOAA NCEI, EMODnet, GMRT all have
excellent data behind 2005-era interfaces), and the beautiful seafloor renders
that go viral are static one-off artwork. Nobody has made it interactive *and*
beautiful. That gap is the whole opportunity.

Curated places, each with a tuned camera, tuned exaggeration, tuned palette, and
a paragraph about why the shape is that shape. The atlas is the product; the
render engine is the moat; a "give me a bbox, get a gorgeous map" tool comes
later, if ever.

### The differentiators we're building toward

1. **Vertical exaggeration as a live, animated control.** Dragging VE from 1x to
   20x and watching an abyssal plain resolve into a mountain range. Nobody
   offers this. It's one shader uniform — and currently a full geometry rebuild.
2. **Lighting as authorship.** Movable sun, multi-azimuth hillshade, ambient
   occlusion. Bathymetric relief reads almost entirely through shading;
   scientific viewers use one flat colormap and one fixed light.
3. **Water as a rendered medium, not an absence.** Toggle "drain the ocean" vs
   "look through it," with depth-based light attenuation.
4. **Data confidence as a visual layer — the most differentiated idea here.**
   GEBCO ships a TID (Type Identifier) grid marking which cells are real
   soundings vs satellite-altimetry interpolation. Render measured terrain crisp
   and interpolated terrain soft, and the map becomes both more honest and more
   beautiful — and tells the story that we have better maps of Mars than of our
   own seafloor. Unclaimed as far as I can tell.
5. **Scale anchoring.** A to-scale Everest in the Mariana Trench.
6. **Every view has a URL and exports a high-res still.** The sharing loop.

### Decisions already made — don't relitigate without a reason

- **Stay on three.js.** Cesium gives globe-scale terrain streaming for free but
  fights hard on custom shading, and custom shading is the entire moat. Borrow
  Cesium's tile conventions, not Cesium.
- **Adopt TypeScript** as we rewrite. Not dogma — this domain is numeric arrays
  with implicit units, and unit confusion is the live bug class here (see the
  projection bug below).
- **Static tiles on a CDN.** No tile server.
- **Git holds the recipe, not the ingredients.** Raw grids stay gitignored;
  `data/sources.json` records provenance.
- **Netlify is the deploy target** (`netlify.toml` owns the build config).

### Explicitly NOT doing yet

A globe. User accounts. A tile server. Multi-resolution streaming. None of these
make a single map more beautiful, and one region isn't beautiful yet.

---

## Current state of the code

Live at https://seafloor-atlas.netlify.app · repo `pkulavic/BathymetricViewer`

| File | What it does |
| --- | --- |
| `main.js` | three.js r162 scene, FlyControls, load → geometry → render. `init()` is a ~100-line closure; `cleanup()` hand-mirrors it. |
| `load_data.js` | `fetch` + `text.split(/\s+/)` parse, on the main thread. |
| `createBuffer.js` | CPU-builds positions, indices, and per-vertex colors. |
| `netlify.toml` | `npm run build && bash scripts/assemble-site.sh`, publishes `_site`. |
| `scripts/assemble-site.sh` | Allowlist site assembly; hard-fails if the bundle is missing. |
| `data/sources.json` | Provenance per grid: source, DOI, license, datum, bbox. Units are in the field names on purpose (`cellSizeDeg`). |

A cleanup pass just landed (4 commits): fixed a broken build, a `Data/` vs
`data/` case mismatch, bracket-and-space filenames, missing GEBCO attribution,
an unchecked `response.ok` that rendered 404 HTML as garbage geometry, and a
canvas-sizing bug that rendered permanently black in an unlaid-out viewport. The
git repo went 3.2 GB → 28 MB (orphaned staged grids, never committed).

### Data on disk

| File | Grid | Notes |
| --- | --- | --- |
| `data/hawaii.asc` | 1663 x 1044 (1.74M cells) | The slice target. Tracked. |
| `data/hawaii-extended.asc` | 5208 x 2196 (11.4M cells) | Gitignored. Too big for the current renderer — a good tiling test. |
| `data/california.asc` | 2024 x 2753 (5.6M cells) | Tracked. |
| `data/pioneer.asc` | 632 x 732 | **Not georeferenced** — empty xllcorner/cellsize, NODATA of 0.0. Don't trust it. |
| `gebco_2024_*.nc` | North Atlantic | Repo root, gitignored. NetCDF source to test the pipeline against. |

All GEBCO 2023, 15 arc-second, WGS 84, meters, negative = below sea level.
Citation: GEBCO Compilation Group (2023) GEBCO 2023 Grid,
doi:10.5285/f98b053b-0cbc-6c23-e053-6c86abc0af7b

`venv/` exists with numpy and matplotlib but will need `xarray`, `rasterio`, and
`netCDF4` added. The **TID grid is a separate GEBCO download** and is needed for
differentiator #4.

---

## Bugs and limits this slice should retire

These all dissolve into the same rewrite, which is why they're one slice.

1. **`maxDepth` is computed wrong** — `createBuffer.js:39-50`. `maxDepth` starts
   at 0, so the first negative elevation flips it positive and every subsequent
   negative value then satisfies `elevation < maxDepth`. It ends as the absolute
   value of the *last* negative cell in scan order. Verified on Hawaii: true max
   depth **6050 m**, computed value **5162 m**. About 15% of the depth range is
   silently clamped flat, and the normalization swings with scan order.

2. **No coordinate system; the terrain is geometrically wrong.**
   `createBuffer.js:7` hardcodes `cellsize = 450` **meters**, isotropic. The
   grid header says `0.004166666667` — 15 arc-**seconds**, an angular unit. Same
   word, different dimension. Real spacing:

   | Region | North-south | East-west |
   | --- | --- | --- |
   | Hawaii (18–22°N) | ~463 m | ~436 m |
   | California (31–42°N) | ~463 m | 397 m → 345 m *varying down the frame* |

   California is horizontally stretched by up to 35%, non-uniformly. For a
   project about revealing real morphology this is the one that matters most.
   Use a real projection; don't hand-roll it — this bug came from hand-rolling.

3. **The 256-entry colormap literal is allocated inside the per-vertex loop** —
   `createBuffer.js:65-320`. Constructed 1.74M times, plus a `new THREE.Color()`
   per vertex. ~445M number allocations per load.

4. **NODATA is never detected.** The check compares `elevation * 8` against
   `-32767`, so it can't match. (Hawaii happens to have zero NODATA cells; other
   grids won't be so lucky.)

5. **Dead branch** — `createBuffer.js:336`, `elevation < -6250` sits after
   `elevation < 0` and is unreachable.

6. **Vertical exaggeration is baked into geometry** — `elevationScale = 8` at
   `createBuffer.js:14`. Changing it rebuilds 1.74M vertices.

7. **Land is a flat green slab.** Everything above sea level gets
   `setRGB(0, 0.5, 0)` regardless of elevation, so the entire Sierra Nevada is
   one color. Visible relief there is shading only. Land needs its own ramp.

8. **Shallow water renders white**, reading as ice — San Francisco Bay is the
   clearest example. Symptom of the broken colormap domain in #1.

9. **The parse blocks the main thread** ~3 s for 10 MB. ESRI ASCII spends ~6
   bytes per value where 2 would do. Unfixable by optimization; needs a format
   change.

10. **One mesh, full resolution, no LOD or tiling.** No path from here to
    exploring an ocean.

---

## The plan

### Phase 0 — Golden-image harness (do this first)

A script that renders N canonical views headlessly and diffs them against
committed reference PNGs, with a tolerance that ignores GPU dithering noise.

Not premature. With agentic development the bottleneck moves from writing code
to verifying it, and for this project verification *is* images. In the session
that produced this brief, two reported "failures" were actually a measurement
racing a throttled render loop — the code was fine both times. Golden images
would have settled it instantly. Also add a `CLAUDE.md` capturing domain
vocabulary: units, datums, tile conventions, which axis is which.

### Phase 1 — Offline pipeline (Python, reproducible)

- One YAML config per atlas entry: bbox, source, resolution, style.
- GEBCO NetCDF (+ TID) → reprojected, resampled, **16-bit heightfield tiles**
  (terrain-RGB PNG or single-channel WebP), 512x512, standard XYZ pyramid.
- Use `xarray`/`rasterio`/GDAL for projection and resampling. Do not hand-roll.
- A tile is ~50–150 KB against 10 MB of ASCII, the browser decodes it for free,
  the CDN caches it, and the pyramid gives LOD for nothing.
- Every tile regenerable from scratch; record provenance in `sources.json`.

### Phase 2 — GPU displacement runtime

- Fixed vertex grid per tile; **vertex shader displaces by the height texture**.
- Vertical exaggeration, colormap, and colormap domain become uniforms.
- Colormap as a 1D LUT texture sampled in the fragment shader. Separate ramps
  for bathymetry and land (fixes #7), with a correct domain (fixes #1, #8).
- Replace `init`/`cleanup` with a `Scene` class owning `dispose()`.
- Frustum culling + per-tile LOD. Validate against `hawaii-extended.asc`.

### Phase 3 — The controls that make it feel alive

- Vertical exaggeration slider, 1x–20x, animated.
- Sun azimuth and elevation.
- Colormap picker.
- These are the demo. If dragging the VE slider isn't delightful, the phase
  isn't done.

### Phase 4 — Verify and ship

- Golden images pass; measure time-to-first-frame against the current ~3 s.
- Deploy; confirm the live site renders rather than trusting a green build.
- Then Hawaii becomes the first real atlas entry: tuned camera, tuned palette,
  and a paragraph on why the Hawaiian-Emperor chain bends.

---

## The bar

**Would you post a screenshot of it?** If an atlas entry doesn't clear that,
it doesn't ship. Stricter and more useful than any technical metric.
