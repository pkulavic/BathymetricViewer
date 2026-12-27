# Backlog

Ordered by priority, top to bottom. Check an item off in the same commit that
finishes it. Longer-term rendering plan: `docs/hawaii-slice-brief.md`.

Timings below come from Playwright with headless Chromium and software GL
(SwiftShader), emulating an iPhone 13. Treat them as relative, not as
real-phone numbers.

## Now

- [x] **Build the colormap once, not per vertex.** The 256-row colormap literal
      in `createBuffer.js` was rebuilt for every underwater vertex. Geometry
      build went from 11 s to ~1 s, and Hawaii time-to-first-frame on the phone
      profile from 9.1 s to 1.7 s (California 18.6 s to 4.3 s). Renders stayed
      pixel-identical.
- [x] **Mobile layout.** Full-bleed map. Slim top bar with the place picker
      (44 px tall, 16 px font so iOS doesn't zoom on focus). Info panel with
      the place name, a short explanation of the place, gesture help and the
      GEBCO credit: a bottom panel on phones (tap or swipe the header to
      open), a left side panel on landscape phones, a floating card on
      desktop. Safe-area insets for the notch. Tap the map to hide all
      controls. First-visit gesture hint on touch devices. Places live in
      `places.js` and can be linked as `#hawaii`, `#california`, etc.
- [x] **Map gestures like Google Earth.** One finger drags the seafloor, pinch
      zooms toward your fingers, two-finger twist rotates, two-finger
      vertical drag tilts. Compass button resets north; reset button and
      double-tap return to the starting view. The starting view is fitted to
      the screen shape and to the space not covered by the controls.
      Desktop: drag, right-drag to rotate and tilt, scroll to zoom,
      WASD/arrows to move, Q/E to rotate, R/F to zoom, double-click to reset.
      FlyControls was replaced rather than kept as a separate mode; WASD
      covers most of what it did.
- [x] **Phone and desktop test suite.** `npm test` runs Playwright with
      software GL: 7 behaviour tests (gestures, taps, buttons, panel, place
      switching, deep links, keyboard, layout overlap on iPhone portrait and
      landscape and desktop) and 4 reference screenshots in
      `tests/viewer.spec.js-snapshots/`. `npm run test:update` rewrites the
      screenshots after an intended visual change; look at them before
      committing. A 2° camera change fails the screenshot tests. Takes ~3 min.
      Time-to-first-frame per place is recorded as a test annotation.
      `BASE_URL=https://seafloor-atlas.netlify.app/ npm test` runs the same
      suite against the deployed site.

## Next: load time and memory

- [x] **Compact data format.** Each grid also ships as `data/<name>.webp`,
      storing int16 meters in the R/G channels, losslessly, plus a
      `data/<name>.json` header with a checksum. Generate both with
      `python_scripts/asc_to_webp.py`. Netlify already Brotli-compresses the
      `.asc`, so the real on-the-wire savings: Hawaii 2.9 → 1.25 MB,
      California 8.9 → 4.0 MB, Pioneer 1.75 → 0.31 MB. If a browser decodes
      the WebP inexactly (checksum mismatch) or can't load it, the viewer
      falls back to the `.asc`, so the `.asc` files still ship. Measured on
      the live site over simulated 4G (9 Mbps, 170 ms): Hawaii ready in
      4.5 → 3.1 s, California 11.6 → 7.1 s.
      **Unverified on real iOS Safari**: only Chromium is available for
      testing here. Check the console for a "falling back" warning.
- [ ] **Instant preview image.** Show a ~100 KB still taken from the starting
      camera pose as soon as the page opens, then crossfade to the live
      render. Reuse the same image as `og:image` for link previews.
- [x] **Shape the terrain on the GPU** (`terrain.js`). A flat vertex grid is
      displaced in the vertex shader by an RGBA half-float texture holding
      height and slopes per cell. Normals and colors are computed per pixel,
      with the colormap as a 256×1 lookup texture. Vertical exaggeration,
      colormap depth range and NODATA are uniforms. Phones use every 2nd
      cell as a vertex (¼ of the vertices) with no visible loss in shading.
      California on the phone profile: peak JS heap 999 MB → 5 MB (≈1.3 GB →
      ≈130 MB including binary buffers), ready in 3.2 s → 0.6 s locally.
      Screenshots match the CPU version within the 1% tolerance: colors
      deliberately still reproduce the old maxDepth bug, to be fixed
      separately.
- [x] **Render only when something changes.** The loop still ticks every
      frame but draws only after the camera moves (any gesture, key,
      animation or damping), the window resizes, or a place loads. An idle
      map makes zero draw calls. Pixel ratio is capped at 1.5 on touch
      devices (2 on desktop).
- [x] **Recover from WebGL context loss.** three.js restores textures and
      buffers itself. The viewer pauses drawing while the context is gone,
      redraws when it returns, and shows a Reload button if it hasn't come
      back within 4 s. Tested by forcing a context loss.
- [x] **Bug: switching datasets mid-load started a second renderer.** The
      renderer, camera and controls are now created once and only the mesh is
      swapped, and stale downloads are cancelled with an `AbortController`.

## Then: make it beautiful

- [x] **Depth range and missing data.** The ocean ramp now spans sea level
      to the true deepest cell (Hawaii 6050 m, not 5162 m). NODATA cells are
      flagged in the height texture and not drawn; their heights are filled
      from the nearest real cell so slopes beside a gap stay sane (fixes
      Pioneer's red patches). The ocean ramp is shaped:
      `t = 0.9 · (1 − (depth/max)^0.6)`. That gives shelves more of the ramp
      and stops before the palest end, so shallow water reads light green,
      not white. Tunable live: `__bathy.set("depthCurve", …)` /
      `("shallowEnd", …)` in the console.
- [x] **Land color ramp**: lowland green → olive → brown → pale rock, over a
      fixed 0–4500 m so a height is the same color everywhere
      (`colormap.js`).
- [x] **Real projection.** `python_scripts/asc_to_webp.py` reprojects each
      georeferenced grid with GDAL (rasterio) to a Transverse Mercator grid
      centred on the region, with square cells in meters (Hawaii 448 m,
      California 415 m). Conformal, so one cell size holds in x and z and
      slopes keep their direction; scale error < 0.3% at these sizes. The
      JSON records the projection, cell size and origin. World units are now
      meters on all axes, so 1× is true scale. California was stretched
      east-west by 13–32% and now isn't. Verified by overlaying the Natural
      Earth coastline (independent data) on the projected land: they line
      up. The `.asc` fallback is drawn with the true cell size at the grid's
      centre latitude (within a few percent). Pioneer has no georeference and
      keeps the assumed 450 m.
- [x] **Live vertical-exaggeration slider** (1×–20×, log scale, default
      8×). It's in the panel's always-visible tools row (one tab, one
      slider), so it works on a phone without opening the panel. A uniform
      change: no geometry rebuild. Kept across place switches.
- [x] **Sun direction**: a Sun tab beside Relief. The slider sets the
      compass bearing the light comes from (shown as N, NNE, …). Default
      northwest at 45° elevation, the shaded-relief convention, replacing the
      old straight-down light; ambient and direct levels are raised slightly
      to keep brightness similar. Hillshading now shows ridges, canyons and
      volcano flanks at every exaggeration. The sun is fixed to the ground,
      not the camera. Console: `__bathy.setSun({ azimuth, elevation,
      ambient, direct })`.
- [ ] **Colormap choice**, as another tab.
- [ ] **Shareable URL for every view** (place, camera, VE, sun) and a
      "save image" button.

## More places (see `docs/datasets.md`)

- [x] **Data pipeline** (`python_scripts/`): `atlas.json` lists each place
      (bbox, source, options); `build_atlas.py` fetches it (GMRT GridServer,
      GeoTIFF/zip by URL, multi-file, or tiled sources), crops, refills
      corrupt land values (`landMaxM`), lays high-res overlays on a base,
      reprojects to Transverse Mercator under a cell budget and writes the
      heightmap. Downloads are cached in `data/raw/` (gitignored).
- [x] **12 new places**:
  - Indonesia: Wallace Line, Banda Sea / Weber Deep, Kawio Barat.
  - Pacific: Mariana Trench, Tonga Trench, Hunga volcano (AUT 2022 10 m
    survey over GMRT), Great Barrier Reef, New Zealand / Zealandia.
  - California: San Francisco Bay (NOAA CUDEM ~3 m, shown at 12 m),
    Monterey Canyon; Pioneer Seamount rebuilt from GMRT with a real
    georeference.
  - Atlantic: Gulf of Mexico salt basins (BOEM 3D seismic), Strait of
    Gibraltar.
- [x] **Sea-level tool** (Sea tab, −150 m to +80 m, with a shoreline).
- [x] Picker grouped by region; per-place data credits; per-place
      starting exaggeration.
- [x] **Depth overlay** (depth button beside the compass): chart-style depth
      labels anchored to the seafloor (spacing follows zoom; no crowding;
      hidden behind ridges and under the controls), a "Deepest …" marker,
      depth contours drawn by the shader (round intervals, every 5th
      stronger, smoothed so flat seafloor doesn't speckle), and a legend
      with the color scale and a meters/feet switch. Units also apply to
      the Sea tool. Both choices are remembered (`units.js`, `depth.js`).
- [x] **Death Valley** (USGS 3DEP 30 m) with an **inland mode** for dry land
      below sea level: land colors throughout with a salt-flat tint below
      0 m, a blue sea-level outline, elevation contours, signed elevation
      labels and a "Lowest point" marker; no Sea tool there.
- [x] **Point Reyes & Tomales Bay** (NOAA CUDEM, 13 m); San Francisco Bay
      widened to Stinson Beach and Bolinas (now 15 m to stay within the
      phone cell budget).
- [ ] Tap or hover to read the depth at any point.
- [ ] Fathoms as a third unit, for nautical readers.
- [ ] **To-scale Everest** in the Mariana Trench (brief differentiator #5).
- [ ] Upgrade Hawaii and California from GEBCO 2023 (local `.asc`) to GMRT
      or GEBCO 2026, and fetch the TID (data-confidence) grids.
- [ ] Hunga before/after: a pre-eruption survey to compare with the 2022
      one.
- [ ] SF Bay at full resolution: the USGS 1 m central-bay survey needs a
      USGS login to download; CUDEM is the public alternative used now.
- [ ] Camera presets per place (a tuned starting view, not just a fit).

## Later / parked

- [x] **Full screen.** A button in the top bar uses the Fullscreen API where
      the browser allows it for a page (Android, desktop). iPhone browsers
      only allow it for video, so there the button explains Add to Home
      Screen. The web app manifest (display: fullscreen) and iPhone meta
      tags make the home-screen app open with no browser bars, and the
      button hides there. App icon and favicon rendered from Hunga's
      caldera.
- [ ] Offline caching of places already viewed (service worker).
- [ ] Tilt-the-phone mode using the gyroscope
- [ ] Tiled pyramid for regions larger than one grid (`hawaii-extended`)
- [ ] Data-confidence layer from the GEBCO TID grid (brief differentiator #4)
- [ ] California shows a straight east–west seam across the deep ocean,
      about a third of the way down. It's in the source grid (likely a GEBCO
      compilation boundary), not the renderer.
- [ ] three.js is ~500 KB of the bundle (~120 KB gzipped). Import only what's
      used, if first-load size starts to matter more than the data.
