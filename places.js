// The atlas: one entry per place. The picker, the URL hash and the info panel
// are all driven from this list. `id` is what appears in the URL (#hawaii).
export const PLACES = [
  {
    id: "hawaii",
    title: "Hawaiian Islands",
    grid: "data/hawaii", // .webp + .json, falling back to .asc
    blurb:
      "The islands are the tops of volcanoes built by a hotspot beneath the " +
      "Pacific Plate. The plate drifts northwest over it, so the islands get " +
      "older and more eroded toward Kauaʻi, and only the Big Island is still " +
      "growing. Their weight bends the seafloor down, which leaves a deep moat " +
      "around the chain and a low swell farther out.",
  },
  {
    id: "california",
    title: "California Margin",
    grid: "data/california", // .webp + .json, falling back to .asc
    blurb:
      "Here the continental shelf is narrow, and canyons such as Monterey cut " +
      "deep into the slope. In the south, the Continental Borderland is a " +
      "drowned landscape of ridges, islands and basins. In the north, the " +
      "Mendocino Fracture Zone runs west from Cape Mendocino, where three " +
      "plates meet.",
  },
  {
    id: "pioneer",
    title: "Pioneer Seamount",
    grid: "data/pioneer", // .webp + .json, falling back to .asc
    blurb:
      "A seamount off central California, west of Half Moon Bay. Note: this " +
      "grid has no geographic coordinates, so its scale is approximate.",
  },
];

export const ATTRIBUTION_SHORT = "Data: GEBCO 2023";
