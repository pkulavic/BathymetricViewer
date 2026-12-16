#!/usr/bin/env bash
# Assemble the deployable static site into _site/.
#
# Deliberately an allowlist, not a copy-everything-minus-exclusions. Adding a
# file to data/ should never silently publish it — a 68 MB grid or an
# unlicensed source would otherwise ship the moment it landed on disk.
set -euo pipefail

cd "$(dirname "$0")/.."

SITE=_site
GRIDS=(hawaii california pioneer)

rm -rf "$SITE"
mkdir -p "$SITE/data"

cp index.html styles.css loading.gif "$SITE/"
cp -r dist "$SITE/"

cp data/sources.json "$SITE/data/"
# Each grid ships as a compact heightmap (.webp + .json header) plus the .asc
# it was made from, which the viewer falls back to if a browser can't decode
# the WebP exactly. Regenerate with python_scripts/asc_to_webp.py.
for grid in "${GRIDS[@]}"; do
  for ext in webp json asc; do
    cp "data/$grid.$ext" "$SITE/data/$grid.$ext"
  done
done

# The bundle is the one thing whose absence silently yields a blank page.
test -s "$SITE/dist/bundle.js" || { echo "FATAL: dist/bundle.js missing or empty" >&2; exit 1; }

echo "Assembled $SITE:"
du -sh "$SITE"
ls -la "$SITE" "$SITE/data"
