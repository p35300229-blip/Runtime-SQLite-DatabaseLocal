#!/usr/bin/env bash
# Build the public site from wwwroot. The public build runs the engine in the page.
set -euo pipefail
cd "$(dirname "$0")"

rm -rf public
mkdir -p public/vendor

cp wwwroot/styles.css public/styles.css
cp wwwroot/app.js public/app.js
cp wwwroot/vendor/leaflet.js public/vendor/leaflet.js
cp wwwroot/vendor/leaflet.css public/vendor/leaflet.css
cp static/sim.js public/sim.js
cp wwwroot/index.html public/index.html

sed -i 's|<script src="/app.js"></script>|<script src="/sim.js"></script>\n<script src="/app.js"></script>|' public/index.html

grep -q '/sim.js' public/index.html
echo "public/ built"
