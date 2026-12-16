// Phone + desktop checks: `npm test`. Update reference screenshots after an
// intended visual change with `npm run test:update`, and look at them before
// committing.
//
// To check a deployed site instead of a local build:
//   BASE_URL=https://seafloor-atlas.netlify.app/ npm test
const { defineConfig } = require("@playwright/test");

const PORT = 9300;
const BASE_URL = process.env.BASE_URL;

module.exports = defineConfig({
  testDir: "tests",
  timeout: 180_000,
  expect: {
    timeout: 120_000,
    // Software GL is deterministic run to run, but allow a little slack so
    // dithering or a single-pixel edge shift doesn't fail the suite.
    toHaveScreenshot: { maxDiffPixelRatio: 0.01 },
  },
  // Each test renders millions of vertices in software; more workers just
  // starve each other.
  workers: 2,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL || `http://localhost:${PORT}/`,
    trace: "off",
    launchOptions: {
      // Software rendering (SwiftShader) everywhere, so results don't depend
      // on the GPU of the machine running the tests.
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    },
  },
  webServer: BASE_URL
    ? undefined
    : {
        command: `npm run build && node tests/serve.js ${PORT}`,
        url: `http://localhost:${PORT}/index.html`,
        reuseExistingServer: false,
        timeout: 120_000,
      },
});
