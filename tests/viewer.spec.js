// End-to-end checks for the viewer on phone and desktop.
//
// Two kinds of test:
//  - Behaviour: gestures, buttons, panel, place switching. These read the
//    camera through window.__bathy.view() rather than comparing pixels.
//  - Screenshots: reference images in tests/viewer.spec.js-snapshots/,
//    rendered at 1x to keep them small.
//
// Software GL renders the big grids at ~2 fps, so touch input is sent through
// CDP with explicit timestamps where timing matters (taps).
const { test, expect, devices } = require("@playwright/test");

// devices[] entries carry defaultBrowserType, which test.use() rejects inside
// a describe block.
const device = (name, extra = {}) => {
  const { defaultBrowserType, ...rest } = devices[name];
  return { ...rest, ...extra };
};
const IPHONE = device("iPhone 13");
const IPHONE_LANDSCAPE = device("iPhone 13 landscape");
const DESKTOP = { viewport: { width: 1280, height: 800 } };

const SETTLE_MS = 900; // control damping after a gesture

// Camera flights (home, north-up) are timed in real milliseconds, but under
// software GL a frame can take ~0.5 s, so poll for the end state rather than
// sleeping a fixed time.
const FLIGHT = { timeout: 10_000 };
const homeError = async (page, home) => Math.abs((await view(page)).d - home.d) / home.d;

async function open(page, hash = "", { skipHint = false } = {}) {
  if (skipHint) {
    await page.addInitScript(() => localStorage.setItem("bathy.hintSeen", "1"));
  }
  const start = Date.now();
  await page.goto(`index.html${hash}`);
  await waitReady(page);
  const ms = Date.now() - start;
  test.info().annotations.push({ type: "time-to-first-frame", description: `${hash || "#hawaii"}: ${ms} ms` });
  return ms;
}

const waitReady = (page) =>
  page.waitForFunction(() => document.body.dataset.state === "ready", null, { timeout: 120_000 });

const view = (page) =>
  page.evaluate(() => {
    const v = window.__bathy.view();
    return { x: v.target.x, z: v.target.z, d: v.distance, polar: v.polar, az: v.azimuth };
  });

const immersive = (page) => page.evaluate(() => document.body.classList.contains("immersive"));

async function touchscreen(page) {
  const cdp = await page.context().newCDPSession(page);
  return {
    send(type, points, timestamp) {
      return cdp.send("Input.dispatchTouchEvent", {
        type,
        ...(timestamp ? { timestamp } : {}),
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    },
    async drag(pointsAt, steps = 10) {
      await this.send("touchStart", pointsAt(0));
      for (let i = 1; i <= steps; i++) await this.send("touchMove", pointsAt(i));
      await this.send("touchEnd", []);
      await page.waitForTimeout(SETTLE_MS);
    },
    // Queue the whole sequence without waiting for each ack, stamped like a
    // real finger; otherwise slow frames stretch a tap past the tap window.
    taps(n, x, y) {
      const t0 = Date.now() / 1000;
      const sends = [];
      for (let i = 0; i < n; i++) {
        sends.push(this.send("touchStart", [[x, y]], t0 + i * 0.12));
        sends.push(this.send("touchEnd", [], t0 + i * 0.12 + 0.06));
      }
      return Promise.all(sends);
    },
  };
}

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function chromeBoxes(page) {
  const boxes = {};
  for (const id of ["topbar", "panel", "map-buttons"]) boxes[id] = await page.locator(`#${id}`).boundingBox();
  return boxes;
}

// ---------------------------------------------------------------------------

test.describe("phone, portrait", () => {
  test.use(IPHONE);

  test("layout fits a phone", async ({ page }) => {
    await open(page);
    await expect(page.locator("#gesture-hint")).toBeVisible();

    const picker = await page.locator("#dataset-selector").boundingBox();
    expect(picker.height).toBeGreaterThanOrEqual(44);

    const b = await chromeBoxes(page);
    expect(overlaps(b.topbar, b.panel)).toBe(false);
    expect(overlaps(b["map-buttons"], b.panel)).toBe(false);
    expect(overlaps(b.topbar, b["map-buttons"])).toBe(false);

    await expect(page.locator("#panel-body")).toBeHidden();
    await page.locator("#panel-toggle").tap();
    await expect(page.locator("#place-blurb")).toBeVisible();
    await expect(page.locator("#help-touch")).toBeVisible();
    await expect(page.locator("#help-mouse")).toBeHidden();
  });

  test("gestures: pan, pinch, twist, tilt, compass", async ({ page }) => {
    await open(page);
    const touch = await touchscreen(page);
    const home = await view(page);

    await touch.drag((i) => [[195 + i * 8, 400 + i * 6]]);
    let v = await view(page);
    expect(Math.hypot(v.x - home.x, v.z - home.z), "one finger pans").toBeGreaterThan(1000);
    expect(Math.abs(v.az - home.az), "one finger doesn't rotate").toBeLessThan(0.01);
    await expect(page.locator("#gesture-hint")).toBeHidden({ timeout: 2000 });

    let before = v;
    await touch.drag((i) => [[150 - i * 8, 400], [240 + i * 8, 400]]);
    v = await view(page);
    expect(v.d, "pinch out zooms in").toBeLessThan(before.d * 0.8);

    before = v;
    await touch.drag((i) => {
      const a = i * 0.06;
      return [[195 - 60 * Math.cos(a), 400 - 60 * Math.sin(a)], [195 + 60 * Math.cos(a), 400 + 60 * Math.sin(a)]];
    });
    v = await view(page);
    expect(v.az - before.az, "clockwise twist turns the map clockwise").toBeGreaterThan(0.4);
    expect(v.az - before.az).toBeLessThan(0.8);
    await expect(page.locator("#compass-needle")).toHaveAttribute(
      "style",
      `transform: rotate(${Math.round((v.az * 180) / Math.PI)}deg);`
    );

    before = v;
    await touch.drag((i) => [[150, 450 - i * 8], [240, 450 - i * 8]]);
    v = await view(page);
    expect(Math.abs(v.polar - before.polar), "two-finger vertical drag tilts").toBeGreaterThan(0.1);

    await page.locator("#compass-btn").tap();
    await expect.poll(async () => Math.abs((await view(page)).az), { message: "compass → north-up", ...FLIGHT }).toBeLessThan(0.01);

    await page.locator("#home-btn").tap();
    await expect.poll(() => homeError(page, home), { message: "reset button → home", ...FLIGHT }).toBeLessThan(0.01);
  });

  test("switching places mid-load leaves one renderer", async ({ page }) => {
    await open(page);
    const picker = page.locator("#dataset-selector");
    await picker.selectOption("california");
    await page.waitForTimeout(150);
    await picker.selectOption("pioneer");
    await page.waitForTimeout(150);
    await picker.selectOption("hawaii");
    await waitReady(page);
    await page.waitForTimeout(2500); // let any stale load finish if it were going to
    expect(await page.locator("canvas").count()).toBe(1);
    await expect(page.locator("#place-title")).toHaveText("Hawaiian Islands");
    expect(new URL(page.url()).hash).toBe("#hawaii");
  });

  test("every place loads", async ({ page }) => {
    const { PLACES } = await import("../places.js");
    for (const { id } of PLACES) {
      await open(page, `#${id}`, { skipHint: true });
      const v = await view(page);
      expect([v.x, v.z, v.d].every(Number.isFinite), id).toBe(true);
    }
  });
});

// Tap timing needs a page that renders reasonably fast in software GL.
test.describe("relief slider", () => {
  test.use({ ...IPHONE, deviceScaleFactor: 1 });

  test("changes vertical exaggeration live; each place opens at its own", async ({ page }) => {
    await open(page, "#hawaii", { skipHint: true });
    const range = page.locator("#tool-range");
    const value = page.locator("#tool-value");
    const ve = () => page.evaluate(() => window.__bathy.get("exaggeration"));

    // Visible without opening the panel, and big enough to use with a thumb.
    await expect(range).toBeVisible();
    expect((await range.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(value).toHaveText("8.0×");
    await expect(page.locator("#tool-relief")).toHaveAttribute("aria-selected", "true");

    const before = await page.screenshot();
    const frames = await page.evaluate(() => window.__bathy.framesRendered());
    await range.fill("1000");
    await expect(value).toHaveText("20×");
    expect(await ve()).toBeCloseTo(20, 5);
    await expect.poll(() => page.evaluate(() => window.__bathy.framesRendered())).toBeGreaterThan(frames);
    await expect.poll(async () => (await page.screenshot()).equals(before), { message: "the map redraws taller" }).toBe(false);

    await range.fill("0");
    await expect(value).toHaveText("1.0×");
    expect(await ve()).toBeCloseTo(1, 5);

    await range.fill("500"); // log scale midpoint: sqrt(20)
    expect(await ve()).toBeCloseTo(Math.sqrt(20), 2);

    // Each place opens at its own exaggeration (default 8x; SF Bay 3x).
    await page.locator("#dataset-selector").selectOption("sfbay");
    await waitReady(page);
    expect(await ve(), "SF Bay opens at its own default").toBe(3);
    await expect(value).toHaveText("3.0×");
    await page.locator("#dataset-selector").selectOption("pioneer");
    await waitReady(page);
    expect(await ve(), "back to the 8x default").toBe(8);
    await expect(value).toHaveText("8.0×");

    const b = await chromeBoxes(page);
    expect(overlaps(b["map-buttons"], b.panel), "taller panel still clears the map buttons").toBe(false);
  });

  test("sun tab turns the light around; each tab keeps its own value", async ({ page }) => {
    await open(page, "#hawaii", { skipHint: true });
    const range = page.locator("#tool-range");
    const value = page.locator("#tool-value");
    const sun = () => page.evaluate(() => window.__bathy.sun().azimuth);

    await page.locator("#tool-sun").tap();
    await expect(page.locator("#tool-sun")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#tool-relief")).toHaveAttribute("aria-selected", "false");
    await expect(value).toHaveText("NW");
    expect(await sun()).toBe(315);

    const before = await page.screenshot();
    await range.fill("500");
    await expect(value).toHaveText("S");
    expect(await sun()).toBeCloseTo(180, 5);
    await expect.poll(async () => (await page.screenshot()).equals(before), { message: "relit" }).toBe(false);

    await page.locator("#tool-relief").tap();
    await expect(value).toHaveText("8.0×");
    await page.locator("#tool-sun").tap();
    await expect(value).toHaveText("S");
  });
});

test.describe("sea level tool", () => {
  test.use({ ...IPHONE, deviceScaleFactor: 1 });

  test("lowers the sea 120 m on the Wallace Line and back", async ({ page }) => {
    await open(page, "#wallace", { skipHint: true });
    const seaLevel = () => page.evaluate(() => window.__bathy.get("seaLevel"));
    const value = page.locator("#tool-value");

    await page.locator("#tool-sea").tap();
    await expect(value).toHaveText("today");
    expect(await seaLevel()).toBe(0);

    const before = await page.screenshot();
    // Slider runs -150 m .. +80 m over 0..1000.
    await page.locator("#tool-range").fill(String(Math.round(((-120 + 150) / 230) * 1000)));
    await expect(value).toHaveText("−120 m");
    expect(await seaLevel()).toBe(-120);
    await expect.poll(async () => (await page.screenshot()).equals(before), { message: "Sundaland appears" }).toBe(false);

    await page.locator("#tool-range").fill("1000");
    await expect(value).toHaveText("+80 m");

    // Kept when switching places, like the other tools.
    await page.locator("#dataset-selector").selectOption("hawaii");
    await waitReady(page);
    expect(await seaLevel()).toBe(80);
  });
});

test.describe("depth overlay", () => {
  test.use({ ...IPHONE, deviceScaleFactor: 1 });

  const labels = (page) => page.evaluate(() => window.__bathy.depthLabels());
  const uniform = (page, name) => page.evaluate((n) => window.__bathy.get(n), name);

  test("shows depths, switches units, remembers both, and turns off", async ({ page }) => {
    await open(page, "#mariana", { skipHint: true });
    await expect(page.locator("#depth-legend")).toBeHidden();
    expect(await labels(page)).toEqual([]);
    expect(await uniform(page, "contourStrength")).toBe(0);

    await page.locator("#depth-btn").tap();
    await expect(page.locator("#depth-btn")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#depth-legend")).toBeVisible();
    expect(await uniform(page, "contourStrength")).toBe(1);
    await expect.poll(() => labels(page)).toContain("Deepest 10,930 m");
    const numbers = (await labels(page)).filter((t) => /^▴?[\d,]+$/.test(t));
    expect(numbers.length, "chart-style depth labels").toBeGreaterThanOrEqual(5);
    await expect(page.locator(".legend-note")).toHaveText("Contours every 1,000 m");
    expect(await uniform(page, "contourInterval")).toBe(1000);

    // Feet: labels, legend, contour spacing (in round feet) and the Sea tool.
    await page.locator('[data-unit="ft"]').tap();
    await expect.poll(() => labels(page)).toContain("Deepest 35,860 ft");
    await expect(page.locator(".legend-note")).toHaveText("Contours every 5,000 ft");
    expect(await uniform(page, "contourInterval")).toBeCloseTo(5000 / 3.28084, 3);
    await page.locator("#tool-sea").tap();
    await page.locator("#tool-range").fill(String(Math.round(((-120 + 150) / 230) * 1000)));
    await expect(page.locator("#tool-value")).toHaveText("−394 ft");

    // Both choices survive a reload.
    await page.reload();
    await waitReady(page);
    await expect(page.locator("#depth-btn")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => labels(page)).toContain("Deepest 35,860 ft");

    await page.locator("#depth-btn").tap();
    await expect(page.locator("#depth-legend")).toBeHidden();
    expect(await labels(page)).toEqual([]);
    expect(await uniform(page, "contourStrength")).toBe(0);
  });

  test("inland places show elevations and dry land below sea level", async ({ page }) => {
    await open(page, "#deathvalley", { skipHint: true });
    expect(await uniform(page, "inland")).toBe(1);
    expect(await uniform(page, "coastline"), "sea-level line drawn").toBeGreaterThan(0);
    await expect(page.locator("#tool-sea"), "no Sea tool inland").toBeHidden();

    await page.locator("#depth-btn").tap();
    await expect(page.locator(".legend-title")).toHaveText("Elevation");
    await expect.poll(() => labels(page)).toContain("Lowest point −85 m");
    const numbers = (await labels(page)).filter((t) => /^−?[\d,]+$/.test(t));
    expect(numbers.length, "elevation labels").toBeGreaterThanOrEqual(5);
    await expect(page.locator(".legend-ticks")).toContainText("0");

    // Back at an ocean place: Sea tool and depth labels return.
    await page.locator("#dataset-selector").selectOption("hawaii");
    await waitReady(page);
    expect(await uniform(page, "inland")).toBe(0);
    await expect(page.locator("#tool-sea")).toBeVisible();
    await expect(page.locator(".legend-title")).toHaveText("Depth");
    await expect.poll(async () => (await labels(page)).some((t) => t.startsWith("Deepest"))).toBe(true);
  });

  test("labels stay out from under the controls", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, "#hawaii", { skipHint: true });
    await page.locator("#depth-btn").click();
    await expect.poll(async () => (await labels(page)).length).toBeGreaterThan(5);
    const overlapping = await page.evaluate(() => {
      const controls = [...document.querySelectorAll("#topbar, #panel, #depth-legend, #map-buttons")].map((e) =>
        e.getBoundingClientRect()
      );
      return [...document.querySelectorAll("#depth-labels .sounding:not([hidden])")].filter((l) => {
        const r = l.getBoundingClientRect();
        return controls.some((c) => r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top);
      }).length;
    });
    expect(overlapping).toBe(0);
  });
});

// Only meaningful against a deployed build (BASE_URL=... npm test): the
// fingerprint is added by scripts/assemble-site.sh, not present locally.
test.describe("deployed caching", () => {
  test.skip(!process.env.BASE_URL, "deploy-only check");

  test("the page loads its code from a fingerprinted URL", async ({ request }) => {
    const html = await (await request.get("index.html")).text();
    const src = html.match(/<script src="(dist\/bundle\.js[^"]*)"/)?.[1];
    expect(src, "script tag").toMatch(/^dist\/bundle\.js\?v=[0-9a-f]{12}$/);
    const page = await request.get("index.html");
    expect(page.headers()["cache-control"]).toContain("max-age=0");
    const bundle = await request.get(src);
    expect(bundle.ok()).toBe(true);
    expect(bundle.headers()["cache-control"]).toContain("immutable");
  });
});

test.describe("full screen", () => {
  test("the button toggles full screen where the browser supports it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, "#hawaii", { skipHint: true });
    const btn = page.locator("#fullscreen-btn");
    await expect(btn).toBeVisible();
    await btn.click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    await expect(btn).toHaveAttribute("aria-label", "Exit full screen");
    await btn.click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
    await expect(btn).toHaveAttribute("aria-pressed", "false");
  });

  test.describe("on iPhone", () => {
    test.use({ ...IPHONE, deviceScaleFactor: 1 });

    test("explains Add to Home Screen instead", async ({ page }) => {
      // iPhone WebKit has no page Fullscreen API, standard or prefixed.
      await page.addInitScript(() => {
        Object.defineProperty(Document.prototype, "fullscreenEnabled", { get: () => false });
        Object.defineProperty(Document.prototype, "webkitFullscreenEnabled", { get: () => false });
      });
      await open(page, "#hawaii", { skipHint: true });
      const tip = page.locator("#fullscreen-tip");
      await expect(tip).toBeHidden();
      await page.locator("#fullscreen-btn").tap();
      await expect(tip).toBeVisible();
      await expect(tip).toContainText("Add to Home Screen");
      await page.locator("#fullscreen-tip-close").tap();
      await expect(tip).toBeHidden();
      expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);

      // The tip and the button stay clear of the other controls.
      await page.locator("#fullscreen-btn").tap();
      const b = await chromeBoxes(page);
      const tipBox = await tip.boundingBox();
      expect(overlaps(tipBox, b.panel)).toBe(false);
      expect((await page.locator("#dataset-selector").boundingBox()).height).toBeGreaterThanOrEqual(44);
    });

    test("opened from the home screen, the button isn't needed", async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
      await open(page, "#hawaii", { skipHint: true });
      await expect(page.locator("#fullscreen-btn")).toBeHidden();
    });
  });

  test("the app is installable: manifest and icons", async ({ page, request }) => {
    await open(page, "#hawaii", { skipHint: true });
    expect(await page.getAttribute('link[rel="manifest"]', "href")).toBe("manifest.webmanifest");
    const manifest = await (await request.get("manifest.webmanifest")).json();
    expect(manifest.display).toBe("fullscreen");
    expect(manifest.start_url).toBe("./");
    for (const icon of manifest.icons) {
      const res = await request.get(icon.src);
      expect(res.ok(), icon.src).toBe(true);
    }
    const touchIcon = await page.getAttribute('link[rel="apple-touch-icon"]', "href");
    expect((await request.get(touchIcon)).ok()).toBe(true);
    expect(await page.getAttribute('meta[name="apple-mobile-web-app-capable"]', "content")).toBe("yes");
  });
});

test.describe("data loading", () => {
  test.use(IPHONE);

  test("uses the compact heightmap, not the text grid", async ({ page }) => {
    const requested = [];
    const warnings = [];
    const fullUrls = [];
    page.on("request", (r) => {
      requested.push(new URL(r.url()).pathname);
      fullUrls.push(r.url());
    });
    page.on("console", (m) => m.type() === "warning" && warnings.push(m.text()));
    await open(page, "#hawaii", { skipHint: true });
    expect(requested).toContain("/data/hawaii.webp");
    expect(requested).toContain("/data/hawaii.json");
    expect(requested).not.toContain("/data/hawaii.asc");
    const meta = await (await page.request.get("data/hawaii.json")).json();
    expect(fullUrls.some((u) => u.endsWith(`/data/hawaii.webp?v=${meta.checksum}`)), "image URL carries the checksum").toBe(true);
    expect(warnings.filter((w) => w.includes("falling back"))).toEqual([]);
  });

  // Grids are projected to square-meter cells (python_scripts/asc_to_webp.py).
  // Before that, every cell was drawn 450 m square, which stretched California
  // east-west: its width/height came out 0.735.
  test("draws grids at true scale", async ({ page }) => {
    await open(page, "#california", { skipHint: true });
    const meta = await (await page.request.get("data/california.json")).json();
    const extent = await page.evaluate(() => window.__bathy.extent());
    expect(meta.cellSizeM).toBeGreaterThan(400);
    expect(meta.cellSizeM).toBeLessThan(430);
    // Phones use every 2nd cell as a vertex, so allow for a dropped last column.
    expect(Math.abs(extent.x - (meta.ncols - 1) * meta.cellSizeM)).toBeLessThanOrEqual(2 * meta.cellSizeM);
    expect(Math.abs(extent.z - (meta.nrows - 1) * meta.cellSizeM)).toBeLessThanOrEqual(2 * meta.cellSizeM);
    expect(extent.x / extent.z, "no longer stretched east-west").toBeLessThan(0.66);
  });

  test("the text-grid fallback is drawn near true scale too", async ({ page }) => {
    await page.route("**/data/california.webp?*", (route) => route.fulfill({ status: 404, body: "" }));
    await open(page, "#california", { skipHint: true });
    const extent = await page.evaluate(() => window.__bathy.extent());
    // 2024 x 2753 cells of 0.0041667°, sized at 36.6°N: 372.7 m x 462.4 m.
    expect(extent.x / extent.z).toBeCloseTo((2023 * 372.7) / (2752 * 462.4), 2);
  });

  test("falls back to the text grid if the heightmap is unusable", async ({ page }) => {
    await page.route("**/data/hawaii.webp?*", (route) => route.fulfill({ status: 404, body: "" }));
    const requested = [];
    page.on("request", (r) => requested.push(new URL(r.url()).pathname));
    await open(page, "#hawaii", { skipHint: true });
    expect(requested).toContain("/data/hawaii.asc");
    const v = await view(page);
    expect(Number.isFinite(v.d)).toBe(true);
  });
});

test.describe("battery and resilience", () => {
  test.use({ ...IPHONE, deviceScaleFactor: 1 });

  const frames = (page) => page.evaluate(() => window.__bathy.framesRendered());

  test("an idle map stops redrawing; moving it redraws", async ({ page }) => {
    await open(page, "#pioneer", { skipHint: true });
    await page.waitForTimeout(1500);
    const idle = await frames(page);
    await page.waitForTimeout(1500);
    expect(await frames(page), "no redraws while idle").toBe(idle);

    const touch = await touchscreen(page);
    await touch.drag((i) => [[195 + i * 8, 400]]);
    expect(await frames(page), "redraws while moving").toBeGreaterThan(idle);
  });

  // Center-of-canvas brightness, from a page screenshot (the WebGL buffer
  // itself isn't readable after compositing).
  async function centerIsLit(page) {
    const png = await page.screenshot({ clip: { x: 185, y: 300, width: 20, height: 20 } });
    // A black frame compresses to a tiny PNG; terrain doesn't.
    return png.length > 600;
  }

  test("recovers when the browser drops and restores the GPU context", async ({ page }) => {
    await open(page, "#pioneer", { skipHint: true });
    expect(await centerIsLit(page)).toBe(true);
    await page.evaluate(() => {
      window.__loseCtx = document.querySelector("canvas").getContext("webgl2").getExtension("WEBGL_lose_context");
      window.__loseCtx.loseContext();
    });
    // Proves the check can tell: with the context gone the canvas is blank.
    await expect.poll(() => centerIsLit(page), { message: "blank while lost", timeout: 5_000 }).toBe(false);
    await page.evaluate(() => window.__loseCtx.restoreContext());
    await expect.poll(() => centerIsLit(page), { message: "terrain drawn again", timeout: 15_000 }).toBe(true);
    await expect(page.locator("body")).toHaveAttribute("data-state", "ready");
  });

  test("offers a reload if the GPU context doesn't come back", async ({ page }) => {
    await open(page, "#pioneer", { skipHint: true });
    await page.evaluate(() =>
      document.querySelector("canvas").getContext("webgl2").getExtension("WEBGL_lose_context").loseContext()
    );
    await expect(page.locator("#reload-btn")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("#loading")).toContainText("unloaded the map");
  });
});

test.describe("phone taps", () => {
  test.use({ ...IPHONE, deviceScaleFactor: 1 });

  test("double-tap resets the view; single tap toggles the controls", async ({ page }) => {
    await open(page, "#pioneer", { skipHint: true });
    const touch = await touchscreen(page);
    const home = await view(page);

    await touch.drag((i) => [[150 - i * 8, 400], [240 + i * 8, 400]]);
    expect((await view(page)).d).toBeLessThan(home.d * 0.8);

    await touch.taps(2, 195, 300);
    await expect.poll(() => homeError(page, home), { message: "double-tap → home", ...FLIGHT }).toBeLessThan(0.01);
    expect(await immersive(page), "double-tap doesn't hide controls").toBe(false);

    await page.waitForTimeout(400);
    await touch.taps(1, 195, 300);
    await page.waitForTimeout(600);
    expect(await immersive(page), "tap hides controls").toBe(true);
    await touch.taps(1, 195, 300);
    await page.waitForTimeout(600);
    expect(await immersive(page), "tap shows controls").toBe(false);
  });
});

test.describe("phone, landscape", () => {
  test.use(IPHONE_LANDSCAPE);

  test("deep link and side panel", async ({ page }) => {
    await open(page, "#california", { skipHint: true });
    await expect(page.locator("#place-title")).toHaveText("California Margin");
    const b = await chromeBoxes(page);
    expect(overlaps(b.topbar, b.panel)).toBe(false);
    expect(overlaps(b["map-buttons"], b.panel)).toBe(false);
  });
});

test.describe("desktop", () => {
  test.use(DESKTOP);

  test("mouse and keyboard", async ({ page }) => {
    await open(page);
    await expect(page.locator("#help-mouse")).toBeVisible();
    await expect(page.locator("#help-touch")).toBeHidden();
    await expect(page.locator("#gesture-hint")).toBeHidden();
    const home = await view(page);

    await page.mouse.move(640, 400);
    await page.mouse.down();
    await page.mouse.move(740, 450, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(SETTLE_MS);
    let v = await view(page);
    expect(Math.hypot(v.x - home.x, v.z - home.z), "drag pans").toBeGreaterThan(1000);

    await page.mouse.wheel(0, -500);
    await page.waitForTimeout(SETTLE_MS);
    const zoomed = await view(page);
    expect(zoomed.d, "wheel zooms").toBeLessThan(v.d);

    // Hold each key until the camera has visibly moved (software GL can be
    // slow enough that a fixed hold time covers only a frame or two).
    const holdUntil = async (key, predicate, arg = null) => {
      await page.keyboard.down(key);
      await page.waitForFunction(predicate, arg, { timeout: 10_000 }).catch(() => {});
      await page.keyboard.up(key);
      await page.waitForTimeout(SETTLE_MS);
    };

    await holdUntil("KeyW", (z0) => window.__bathy.view().target.z < z0 - 100, zoomed.z);
    v = await view(page);
    expect(v.z, "W moves north").toBeLessThan(zoomed.z - 100);

    await holdUntil("KeyE", () => Math.abs(window.__bathy.view().azimuth) > 0.2);
    expect(Math.abs((await view(page)).az), "E rotates").toBeGreaterThan(0.2);

    await page.mouse.dblclick(640, 400);
    await expect.poll(() => homeError(page, home), { message: "double-click → home", ...FLIGHT }).toBeLessThan(0.01);
  });
});

// ---------------------------------------------------------------------------
// Reference screenshots (1x, so the PNGs stay small)
// ---------------------------------------------------------------------------

test.describe("screenshots", () => {
  test.describe("phone", () => {
    test.use({ ...IPHONE, deviceScaleFactor: 1 });
    test("hawaii, portrait", async ({ page }) => {
      await open(page, "#hawaii", { skipHint: true });
      await expect(page).toHaveScreenshot("phone-hawaii.png");
      await page.locator("#panel-toggle").tap();
      await expect(page).toHaveScreenshot("phone-hawaii-panel.png");
    });
  });

  test.describe("phone, depths on", () => {
    test.use({ ...IPHONE, deviceScaleFactor: 1 });
    test("mariana, depth overlay", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("bathy.depths", "1"));
      await open(page, "#mariana", { skipHint: true });
      await expect.poll(() => page.evaluate(() => window.__bathy.depthLabels().length)).toBeGreaterThan(5);
      await page.waitForTimeout(500); // label fade-in
      await expect(page).toHaveScreenshot("phone-mariana-depths.png");
    });
  });

  test.describe("phone landscape", () => {
    test.use({ ...IPHONE_LANDSCAPE, deviceScaleFactor: 1 });
    test("california, landscape", async ({ page }) => {
      await open(page, "#california", { skipHint: true });
      await expect(page).toHaveScreenshot("landscape-california.png");
    });
  });

  test.describe("desktop", () => {
    test.use(DESKTOP);
    test("hawaii, desktop", async ({ page }) => {
      await open(page, "#hawaii");
      await expect(page).toHaveScreenshot("desktop-hawaii.png");
    });
  });
});
