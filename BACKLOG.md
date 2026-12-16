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
- [ ] **Mobile layout.** Full-bleed map. Slim top bar with the place picker
      (≥44 px tall, ≥16 px font so iOS doesn't zoom on focus). Pull-up bottom
      panel holding the place name, the "why it looks like this" text and the
      GEBCO credit. `viewport-fit=cover` plus `env(safe-area-inset-*)`. In
      landscape the panel becomes a left side panel. Tapping the map hides
      all chrome. Remove the keyboard help panel on touch devices.
- [ ] **Map gestures like Google Earth.** One finger drags the seafloor, pinch
      zooms, two-finger twist rotates, two-finger vertical drag tilts.
      Compass button resets north and tilt; reset button (and double-tap)
      returns to the starting view. Add `touch-action: none` on the canvas.
      Today a touch drag spins the camera and nothing moves or zooms.
      Keep FlyControls as an optional desktop mode.
- [ ] **Phone screenshot check.** Commit the Playwright script used above:
      iPhone portrait and landscape plus desktop, for each dataset. It records
      time-to-first-frame and fails on an image diff. This is the light
      version of Phase 0 in the brief.

## Next: load time and memory

- [ ] **Compact data format.** Store heights as int16 packed into the R/G
      channels of a lossless WebP. Hawaii: 10.1 MB text to 1.25 MB.
      California: 29 MB to 4.0 MB. The browser decodes it off the main
      thread. Decode with `colorSpaceConversion: 'none'` and
      `premultiplyAlpha: 'none'` so bytes come through exact. Add the new
      files to the allowlist in `scripts/assemble-site.sh`.
- [ ] **Instant preview image.** Show a ~100 KB still taken from the starting
      camera pose as soon as the page opens, then crossfade to the live
      render. Reuse the same image as `og:image` for link previews.
- [ ] **Shape the terrain on the GPU.** Use a fixed vertex grid; the vertex
      shader displaces it by the height texture, and normals and colors are
      computed per pixel. Phones can use ~1/4 of the vertices without losing
      visible detail, because the lighting detail comes from the texture.
      Fixes phone memory: switching to California currently peaks at
      ~460 MB of JS heap. See brief Phase 2.
- [ ] **Bug: switching datasets mid-load starts a second renderer.**
      `cleanup()` runs before the first load has a renderer to clean up, so
      both loads finish, each appends a canvas and runs its own render loop.
      Cancel stale loads with a token or `AbortController`.
- [ ] **Render only when something changes**, and cap the pixel ratio around
      1.5 on touch devices, to save battery and heat. Keep the per-frame
      `syncRendererSize` check.
- [ ] **Recover from WebGL context loss** when the phone backgrounds the tab:
      handle `webglcontextlost` and `webglcontextrestored`, or show a
      "tap to reload" overlay.

## Then: make it beautiful

- [ ] **Bug: depth range and missing-data handling.** `maxDepth` ends up as
      the last negative cell scanned rather than the deepest (Hawaii:
      computed 5162 m, actual 6050 m), which also makes shallow water render
      white. The NODATA check compares a scaled value, so it never matches.
      The `elevation < -6250` branch can never run.
- [ ] **Separate land color ramp**; land is currently one flat green.
- [ ] **Real projection**: cell size is hardcoded at 450 m, so California is
      stretched up to 35% east–west. See brief bug #2.
- [ ] **Live vertical-exaggeration slider** (1×–20×). On phones, use the
      one-tool, one-slider pattern in the bottom panel (VE · Sun · Color).
- [ ] **Sun position and colormap controls**, in the same panel.
- [ ] **Shareable URL for every view** (place, camera, VE, sun) and a
      "save image" button.

## Later / parked

- [ ] Installable home-screen app (manifest, icons, offline caching of
      places already viewed)
- [ ] Tilt-the-phone mode using the gyroscope
- [ ] Tiled pyramid for regions larger than one grid (`hawaii-extended`)
- [ ] Data-confidence layer from the GEBCO TID grid (brief differentiator #4)
- [ ] Pioneer Seamount: its grid isn't georeferenced. Re-source it or drop
      it from the picker.
- [ ] Favicon
