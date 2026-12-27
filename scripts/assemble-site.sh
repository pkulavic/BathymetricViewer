#!/usr/bin/env bash
# Assemble the deployable static site into _site/.
#
# Deliberately an allowlist, not a copy-everything-minus-exclusions. Adding a
# file to data/ should never silently publish it — a 68 MB grid or an
# unlicensed source would otherwise ship the moment it landed on disk.
set -euo pipefail

cd "$(dirname "$0")/.."

SITE=_site
# Every place in places.js. Hawaii and California also ship their source .asc
# as a fallback (see load_data.js); the rest exist only as heightmaps.
GRIDS=(hawaii california sfbay pointreyes deathvalley pioneer wallace banda kawio mariana tonga hunga zealandia reef monterey gibraltar gulf)
ASC_GRIDS=(hawaii california)

rm -rf "$SITE"
mkdir -p "$SITE/data"

cp index.html styles.css loading.gif manifest.webmanifest "$SITE/"
cp -r icons "$SITE/"
cp -r dist "$SITE/"

cp data/sources.json "$SITE/data/"
# Each place ships as a compact heightmap (.webp + .json header), built by
# python_scripts/build_atlas.py or asc_to_webp.py.
for grid in "${GRIDS[@]}"; do
  for ext in webp json; do
    cp "data/$grid.$ext" "$SITE/data/$grid.$ext"
  done
done
for grid in "${ASC_GRIDS[@]}"; do
  cp "data/$grid.asc" "$SITE/data/$grid.asc"
done

# The bundle is the one thing whose absence silently yields a blank page.
test -s "$SITE/dist/bundle.js" || { echo "FATAL: dist/bundle.js missing or empty" >&2; exit 1; }

# Fingerprint the bundle URL in the deployed page. index.html is revalidated
# on every load, but the bundle is cached (netlify.toml); with a fixed URL a
# phone could pair a new page with yesterday's code, e.g. a new button with
# no handler behind it. A new hash per build means a new URL per build.
BUNDLE_HASH=$(sha256sum "$SITE/dist/bundle.js" | cut -c1-12)
sed -i "s#src=\"dist/bundle.js\"#src=\"dist/bundle.js?v=$BUNDLE_HASH\"#" "$SITE/index.html"
grep -q "dist/bundle.js?v=$BUNDLE_HASH" "$SITE/index.html" ||
  { echo "FATAL: could not fingerprint the bundle URL in index.html" >&2; exit 1; }
echo "bundle fingerprint: $BUNDLE_HASH"

echo "Assembled $SITE:"
du -sh "$SITE"
ls -la "$SITE" "$SITE/data"
