// The atlas: one entry per place. The picker (grouped by region), the URL hash
// and the info panel are all driven from this list. `id` is what appears in
// the URL (#hawaii) and names the data files (data/<id>.webp + .json).
// Optional `exaggeration` is the vertical exaggeration a place opens at
// (default 8x). `inland: true` marks a place with no ocean (Death Valley):
// ground below sea level is dry land, and the overlay shows elevations.
//
// Data for most places is built by python_scripts/build_atlas.py from
// python_scripts/atlas.json; Hawaii and California by asc_to_webp.py.

const GEBCO_2023 = {
  short: "Data: GEBCO 2023",
  full:
    "Bathymetry: GEBCO Compilation Group (2023) GEBCO 2023 Grid.",
  url: "https://doi.org/10.5285/f98b053b-0cbc-6c23-e053-6c86abc0af7b",
};

const GMRT = {
  short: "Data: GMRT",
  full:
    "Bathymetry: Global Multi-Resolution Topography (GMRT). Ryan, W.B.F. et al. " +
    "(2009), Geochem. Geophys. Geosyst., 10, Q03014, doi:10.1029/2008GC002332. CC BY 4.0.",
  url: "https://www.gmrt.org",
};

const BOEM = {
  short: "Data: BOEM 3D seismic",
  full:
    "Bathymetry: Bureau of Ocean Energy Management (2016), Northern Gulf of Mexico " +
    "Deepwater Bathymetry Grid from 3D Seismic (40 ft grid, shown here at ~60 m). " +
    "Public domain.",
  url: "https://www.boem.gov/Gulf-of-Mexico-Deepwater-Bathymetry/",
};

const CUDEM = {
  short: "Data: NOAA CUDEM (~3 m)",
  full:
    "Topography and bathymetry: NOAA NCEI Continuously Updated Digital Elevation " +
    "Model (CUDEM), 1/9 arc-second (~3 m) tiles, shown here at 12 m. Public domain.",
  url: "https://coast.noaa.gov/htdata/raster2/elevation/NCEI_ninth_Topobathy_2014_8483/",
};

const USGS_3DEP = {
  short: "Data: USGS 3DEP (30 m)",
  full:
    "Elevation: U.S. Geological Survey 3D Elevation Program (3DEP), 1 arc-second " +
    "(~30 m) DEM, shown here at ~46 m. Public domain.",
  url: "https://www.usgs.gov/3d-elevation-program",
};

const GMRT_AND_HUNGA_SURVEY = {
  short: "Data: AUT 2022 survey + GMRT",
  full:
    "Summit: Ribó, M. & Cronin, S.J. (2023), Hunga Volcano seafloor bathymetry " +
    "(May 2022 multibeam, 10 m), Auckland University of Technology, " +
    "doi:10.24135/10292/21724, CC BY 4.0. Surroundings: GMRT, Ryan et al. (2009), " +
    "doi:10.1029/2008GC002332, CC BY 4.0.",
  url: "https://doi.org/10.24135/10292/21724",
};

export const PLACES = [
  // ---- Indonesia ----
  {
    id: "wallace",
    region: "Indonesia",
    title: "The Wallace Line",
    credit: GMRT,
    blurb:
      "West of Bali the Sunda Shelf is barely 100 m deep. In the last ice age " +
      "the sea was about 120 m lower, and Java, Sumatra, Borneo and Bali were " +
      "one landmass joined to Asia. The Lombok Strait, just east of Bali, is " +
      "narrow but deep, and it never closed. Animals couldn't cross it, which is " +
      "why Asian wildlife stops at Bali and Australian-type wildlife begins on " +
      "Lombok: the boundary Alfred Russel Wallace described in the 1850s. Try " +
      "the Sea tool and lower the sea by 120 m.",
  },
  {
    id: "banda",
    region: "Indonesia",
    title: "Banda Sea and Weber Deep",
    credit: GMRT,
    blurb:
      "Here the edge of the Australian continent collides with Indonesia, and " +
      "the Banda Arc of islands curls around into a horseshoe. Inside the curve " +
      "lies Weber Deep, more than 7 km deep: the deepest point in any ocean that " +
      "isn't a trench. It's thought to have opened as the crust slid apart along " +
      "a huge, gently dipping fault, the Banda Detachment.",
  },
  {
    id: "kawio",
    region: "Indonesia",
    title: "Kawio Barat volcano",
    credit: GMRT,
    blurb:
      "North of Sulawesi, the small Molucca Sea plate is being pushed down on " +
      "both sides at once. Above it, in the Sangihe arc, the submarine volcano " +
      "Kawio Barat rises roughly 3.8 km from the seafloor. Its summit, nearly " +
      "2 km down, has hydrothermal vents with their own communities of life, " +
      "filmed by the joint US–Indonesian INDEX-SATAL expedition in 2010.",
  },

  // ---- Pacific ----
  {
    id: "mariana",
    exaggeration: 4,
    region: "Pacific",
    title: "Mariana Trench",
    credit: GMRT,
    blurb:
      "Some of the oldest seafloor in the ocean sinks beneath the Mariana " +
      "Islands here. Near the trench's southern end is the Challenger Deep, the " +
      "deepest known place on Earth, about 10,935 m down. Set Everest (8,849 m) " +
      "on its floor and there would still be more than 2 km of water above the " +
      "summit.",
  },
  {
    id: "tonga",
    exaggeration: 4,
    region: "Pacific",
    title: "Tonga Trench",
    credit: GMRT,
    blurb:
      "The Pacific Plate dives westward beneath Tonga, carving one of the " +
      "deepest trenches on Earth. Its deepest point, the Horizon Deep, is about " +
      "10,800 m down: second only to the Challenger Deep, and the deepest place " +
      "in the Southern Hemisphere. The volcanic ridge above it includes Hunga " +
      "Tonga–Hunga Haʻapai, whose 2022 eruption was one of the most violent in " +
      "the modern record.",
  },
  {
    id: "hunga",
    exaggeration: 3,
    region: "Pacific",
    title: "Hunga volcano (after 2022)",
    credit: GMRT_AND_HUNGA_SURVEY,
    blurb:
      "In January 2022 this submarine volcano produced one of the most violent " +
      "eruptions in the modern record. Surveys in the months after found that " +
      "its caldera had collapsed: the floor was about 700 m deeper than before, " +
      "and the islands that had stood above it were almost gone. The summit " +
      "area here is the May 2022 survey at 10 m resolution; the surroundings " +
      "come from older, coarser data.",
  },
  {
    id: "reef",
    region: "Pacific",
    title: "Great Barrier Reef",
    credit: GMRT,
    blurb:
      "The world's largest coral reef system, seen here just north of Cairns. " +
      "Behind the outer barrier reefs lies a shallow lagoon dotted with " +
      "individual reefs; just beyond it, the continental slope drops away " +
      "toward the Queensland Trough, more than 1 km deep.",
  },
  {
    id: "zealandia",
    region: "Pacific",
    title: "New Zealand and Zealandia",
    credit: GMRT,
    blurb:
      "New Zealand is the highest ground of Zealandia, a continent about 94% " +
      "under water. Its drowned plateaus, such as the Challenger Plateau to the " +
      "west and the Chatham Rise to the east, are continental crust: far " +
      "shallower than the ocean floor around them. Off the North Island's east " +
      "coast, the Hikurangi Trough marks where the Pacific Plate slides beneath.",
  },
  {
    id: "hawaii",
    region: "Pacific",
    title: "Hawaiian Islands",
    credit: GEBCO_2023,
    blurb:
      "The islands are the tops of volcanoes built by a hotspot beneath the " +
      "Pacific Plate. The plate drifts northwest over it, so the islands get " +
      "older and more eroded toward Kauaʻi, and only the Big Island is still " +
      "growing. Their weight bends the seafloor down, which leaves a deep moat " +
      "around the chain and a low swell farther out.",
  },

  // ---- California ----
  {
    id: "california",
    region: "California",
    title: "California Margin",
    credit: GEBCO_2023,
    blurb:
      "A continental margin is where a continent ends and the deep ocean floor " +
      "begins: a shallow shelf, a steep slope, then the abyss. " +
      "Here the continental shelf is narrow, and canyons such as Monterey cut " +
      "deep into the slope. In the south, the Continental Borderland is a " +
      "drowned landscape of ridges, islands and basins. In the north, the " +
      "Mendocino Fracture Zone runs west from Cape Mendocino, where three " +
      "plates meet.",
  },
  {
    id: "sfbay",
    exaggeration: 3,
    region: "California",
    title: "San Francisco Bay",
    credit: CUDEM,
    blurb:
      "Most of the bay is only a few meters deep, but at the Golden Gate the " +
      "tide squeezes through a gap about 1.6 km wide and has scoured a channel " +
      "more than 100 m deep under the bridge. Just outside, the ebb tide has " +
      "built a huge horseshoe-shaped sandbar, the San Francisco Bar. Up the " +
      "Marin coast are Stinson Beach and Bolinas, beside Bolinas Lagoon, where " +
      "the San Andreas Fault runs out to sea. Mount Tamalpais rises 785 m " +
      "above them.",
  },
  {
    id: "pointreyes",
    exaggeration: 3,
    region: "California",
    title: "Point Reyes & Tomales Bay",
    credit: CUDEM,
    blurb:
      "Point Reyes rides on the Pacific Plate. The San Andreas Fault runs " +
      "straight up the long, narrow valley from Bolinas Lagoon to Tomales Bay, " +
      "which is the fault zone flooded by the sea. The peninsula's granite " +
      "matches rock hundreds of kilometers to the south, carried here by the " +
      "fault over millions of years, and in the 1906 earthquake the ground " +
      "near Olema shifted about 5 m in a moment. Drakes Bay curves along the " +
      "south shore.",
  },
  {
    id: "monterey",
    exaggeration: 4,
    region: "California",
    title: "Monterey Canyon",
    credit: GMRT,
    blurb:
      "One of the largest submarine canyons on the Pacific coast of North " +
      "America, comparable in scale to the Grand Canyon. It starts almost at " +
      "the beach in Monterey Bay and cuts down the continental slope to more " +
      "than 3 km below sea level. Underwater avalanches of sediment still race " +
      "down it.",
  },
  {
    id: "pioneer",
    region: "California",
    title: "Pioneer Seamount",
    credit: GMRT,
    blurb:
      "An extinct volcano about 95 km off the coast southwest of San Francisco, " +
      "rising from the foot of the continental slope to less than 1,000 m below " +
      "the surface. NOAA once listened to the ocean from its summit with a " +
      "cabled hydrophone array, recording whales and earthquakes. The Farallon " +
      "Islands poke above the sea at the top right.",
  },

  {
    id: "deathvalley",
    inland: true,
    exaggeration: 3,
    region: "California",
    title: "Death Valley",
    credit: USGS_3DEP,
    blurb:
      "Badwater Basin, 86 m below sea level, is the lowest point in North " +
      "America; about 30 km to the west, Telescope Peak rises to 3,366 m. The " +
      "valley is a block of crust sinking between faults as the region slowly " +
      "stretches apart. The blue line marks sea level: everything inside it is " +
      "dry land below the level of the ocean. During the ice ages it held a " +
      "lake, Lake Manly, up to about 180 m deep.",
  },

  // ---- Atlantic ----
  {
    id: "gulf",
    region: "Atlantic",
    title: "Gulf of Mexico salt basins",
    credit: BOEM,
    blurb:
      "Under this seafloor lies a thick layer of salt, laid down when the young " +
      "Gulf repeatedly dried out about 160 million years ago. Buried under " +
      "sediment, the salt flows like slow glacier ice: it bulges up as domes, " +
      "leaves sunken mini-basins between them, and has pushed out over the " +
      "deeper seafloor to form the lobed cliff of the Sigsbee Escarpment along " +
      "the bottom. This grid was mapped from oil-industry 3D seismic surveys.",
  },
  {
    id: "gibraltar",
    region: "Atlantic",
    title: "Strait of Gibraltar",
    credit: GMRT,
    blurb:
      "About 5.3 million years ago the Mediterranean, which had largely dried " +
      "out, refilled from the Atlantic through this strait. One hypothesis, the " +
      "Zanclean flood, holds that the inrush carved an erosion channel nearly " +
      "400 km long and several hundred meters deep, from the Gulf of Cádiz into " +
      "the Alboran Sea, possibly in just a few years. How fast it really " +
      "happened is still debated.",
  },
];

export const REGIONS = [...new Set(PLACES.map((p) => p.region))];

// Where a first visit (no #place in the URL) starts.
export const DEFAULT_PLACE_ID = "hawaii";
