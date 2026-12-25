# Lawinen-Panorama

PeakFinder-style 360° panorama with avalanche-relevant slopes coloured, idea based on PeakFinder + Skitourenguru.
Chosen approach: rendered panorama from a position (no live camera AR), later an offline-capable PWA.

## State (22 Dec 2026)
- `index.html` + `js/risk.js` (native ES module, user 25 Dec 2026), no build step. Run: `python3 -m http.server 8000 --bind 127.0.0.1`, open http://localhost:8000
- Ray-cast panorama, slope classes 30/35/40/45°, peak names, tap for slope/aspect/elevation
- Layers button (icons/ui/layers.svg, below ⚙ and locate) opens a popover with switches Hangneigung / Günstig / ungünstig /
  Höhenlinien (user, 23 Dec 2026: layers not in ⚙); tap elsewhere or Esc closes it. ⚙ keeps 'Hangneigung zeigt' (which slopes).
- Slope layer switch (#slopes, localStorage 'slopes'): renderer keeps two images (pano, relief).
  Switched off, the legend is hidden (user decision 22 Dec 2026: no warning banner). The choice survives reloads.
- All icons are files in icons/ui (in the SW shell list; bump VERSION when adding one): settings.svg (three dots, the
  '⚙ sheet' in these notes), locate.svg (crosshair), collapse.svg, and templates the app fills in by id:
  aspect-rose.svg (petal ids N..NW), elevation.svg (#band, #line1/#line2), compass.svg (#view wedge, #needle), layers.svg, map.svg (map view).
  No 'Panorama berechnen' button: closing the settings sheet recalculates if lat/lon changed.
- Map view (icons/ui/map.svg button next to layers; user, 23 Dec 2026: OpenTopoMap, tap = set viewpoint): own small
  slippy map in index.html (MAP, mapRender, mapZoom; drag, pinch, wheel, +/-, Esc), no library. Shows the viewpoint with the
  field-of-view wedge; a tap sets a pin + card with elevation (if the tile is loaded) and 'Hierhin stellen ›' (moves, recalculates,
  same direction). Tiles https://{a,b,c}.tile.opentopomap.org (CORS ok, crossOrigin=anonymous), attribution on the map.
  SW caches them cache-first in 'map-tiles' (max 2000); CSP img-src + connect-src allow *.tile.opentopomap.org.
- Offline fields (user, 23 Dec 2026): map view download button (icons/ui/download.svg) or ⚙ 'Offline-Felder auf der Karte wählen'
  switches the map to field mode: grid of z12 web-map tiles (~6.7 km), tap to select (blue), saved green, grey = no own data.
  Only fields with own tiles (built from data/raw; no AWS downloads, user decision) can be chosen; a field stores the own
  terrain tiles within reach of any point in it (z14 4 km, z13 10 km, z12 20 km, z11 25 km) + OpenTopoMap z11-13 only
  (their server asks apps to avoid mass downloads). Bulletins and peak names are stored too. localStorage 'cells';
  deleting a field removes only tiles no other saved field needs. Replaced the old 2/5/10 km 'Gebiet speichern'.
  2 fields near Hindelang: 218 tiles, 25.6 MB, ~10 s; offline panorama from inside checked (network off).
- Tap info card ('Hierhin stellen ›'): moves the viewpoint to the tapped spot (lat/lon fields) and recalculates, same direction.
- Direction: compass at the bottom (rose, blue wedge = horizontal field of view, 'SW 225°'); the ◀ ▶ bar is gone,
  turning is by drag, wheel or arrow keys.
- Bulletin chip shows EAWS-style symbols for the main problem: level bar (split colours if the level depends on elevation),
  problem pictogram, aspect rose, elevation icon; '+N' for more problems. Tap opens the sheet: heading = danger level
  (subtitle only if split by elevation/time), one card per problem with the same symbols, full text under 'Beschreibung'. The sheet no longer opens
  on start unless ⚙ 'Lagebericht beim Start öffnen' (localStorage 'bullOnStart'). No/expired bulletin: text + '!' as before.
  Problem pictograms: EAWS colour SVGs (avalanches.org/downloads, user downloaded; no licence text found, credited in
  Grenzen & Quellen) in icons/problems/<problemType>.svg. 7 of 8 types; favourable_situation has none (name shown).
  The two optional-set files (cornices, no_distinct) got viewBox="0 0 600 600" added, else they crop at 40 px.
- Layer 'Günstig / ungünstig' (switch #rating in the layers popover, localStorage 'rating'; user wanted
  it as a layer, 22 Dec 2026; the two colour layers exclude each other, both off = relief; the rating image 'rated' is only
  computed while the layer is on. Functions munter/levelAt/coreMembership/maxSlopeTile in js/risk.js): own
  implementation of published Skitourenguru wiki rules (a0004 GRM, a0023 Kernzone, a0055), area-wide, not for routes.
  Level at the point = bulletin level for that elevation (max over day periods), lowered by 1 outside the Kernzone;
  Kernzone = union of problem aspects/elevations, elevation edges logistic (tau 100 m), never below 1400 m, gliding snow
  only if alone, with per-problem levels only the highest. Steepest slope in a square window: 20 m (levels 1-2),
  70 m (3), 100 m (4-5); computed per tile and radius, cached in tiles as '<key>:m<r>'. Munter limits: 50° - 5° x level;
  ungünstig >= limit, grenzwertig within 5° below, günstig below, nothing where the window stays < 30°.
  Two layers (user, 23 Dec 2026): 'Erfahrene' (#rating, Munter) and 'Einsteiger' (#ratingB, SLF beginner limits from a0004,
  5° stricter: 40/35/30/25°; white cut-off min(30°, limit)). Colour layers exclude each other: localStorage 'layer' =
  slopes|expert|beginner|none (setLayer, ratingVariant).
  renderPanorama ray-casts into hits + contours, then paint() colours hits into pano/relief/rated; layer and filter
  changes only call paint() (~0.2 s plain, ~0.45 s with rating) instead of re-casting (~2.3 s). Still the GRM rules, NOT SLABS (SLABS coefficients not available).
  Shown as a continuous risk 0..3 (user, 23 Dec 2026): risk=(msa-(limit-10))/5, so 1 = 5° below the limit, 2 = limit,
  3 = 5° above; colour ramp RAMP/rampRGB green (0-1), orange (1-2), red (2-3); legend is a gradient bar with 0-3.
  Without a valid bulletin this layer shows all steep slopes (slope classes). Render ~3 s instead of ~2.7 s.
  Limits: one bulletin region (the viewer's) for the whole panorama; no intermediate levels (a0026); no forest; point
  aspect instead of the slope's aspect share; no spontaneous avalanches; far away coarse tiles smooth the slope.
  Rocky summit areas come out ungünstig because the steepest spot within 20 m is often > 45°.
- Layer 'SLABS-Risiko' (#ratingS, layer key 'slabs', functions slabs/msa40Tile/pctSlopeTile in js/risk.js; 23 Dec 2026): own implementation of
  Degraeuwe et al. 2024 (CRST 221, 104169, CC BY 4.0; PDF in data/, gitignored). logit = K + s1(MSA40) + ln4.3*DL + s2(DCE) + ln3.4*AOF.
  s1/s2 are only published as plots: nodes from Table 1 + Fig. 2, monotone cubic, held above 45° / 960 m. Limits from Fig. 3:
  elevated RR >= 2.52, high RR >= 6.73 (RR = ratio to average risk); K calibrated on Fig. 3 (DL1, AOF1, deep inside -> 40°);
  all 8 panels of Fig. 3 reproduce within ~1° / ~30 m (check script was in the scratchpad). Display 0..3 on log scale
  (1 = 2.52, 2 = 6.73), white below 0 (RR < 0.94).
  Coloured in fixed steps, not as a ramp: green up to 2.5x, orange up to 6.7x, red above (SLABS_RGB, CSS --s1..--s3);
  legend and tap info give only multiples of the average risk, no günstig/ungünstig (user, 25 Dec 2026). Simplified: MSA40 = 85th percentile in a 70 m square (paper: relevant
  slope area following folds), AOF = point aspect 0/1, per problem DCE/AOF, most critical problem counts; level 1 without
  core zone uses the paper's default (W-N-SE above 2000 m). The wiki's newer formula (msa70, ele term, C0-C3) has no numbers.
- Contour lines (Höhenlinien): 100 m (fade out 6-12 km), 500 m darker; separate layer over the panorama,
  switch in the layers popover (localStorage 'contours').
  Height labels on the lines (labelContours): 500 m everywhere, 100 m within 6 km, only on flat-ish runs, no overlaps, per height 1 on a phone (leftmost), up to 3 on wide screens. Drawn only where the visible surface crosses a level, never across hidden gaps.
- Workflow: develop test-first (see Tests) and check locally (http.server, above), then commit + push, then `scripts/deploy.sh`.
- View pans left/right and up/down (drag, wheel, arrow keys; image covers +60°..-60°, 70° tall on screen).
  After render the view is raised so the nearby skyline is visible (fitView); labels near edges stay on screen.
- UI German, winter-relief style after the mockup `Lawinen-Panorama · Winter-Relief.html` (mobile first, 390x844 frames):
  bulletin chip with symbols opens the sheet (no sheet on start by default); ⚙ sheet holds view mode, manual filter,
  lat/lon, limits and sources (not in the mockup, kept so no feature is lost). Default view: 47.49453, 10.44531, looking SW.
- Bulletin popup and hotspot filter (all listed avalanche problems: aspect + elevation, slope >= 30°)
- User confirmed terrain rendering in a normal browser. Restyle checked by Claude in headless Chrome with the live bulletin
  (22 Dec 2026: Allgäuer Alpen Ost, level 2, Altschnee); not yet checked by the user.
- Tiles are decoded by decodePNG (DecompressionStream), not via canvas: Firefox strict mode / private windows, Brave and
  Safari add noise to canvas pixel reads (1 step red = 256 m), which made every slope purple in Firefox.
  Canvas is only the fallback for browsers without DecompressionStream.
- Claude's file preview blocks the external requests ("Failed to fetch").
- Local LiDAR tiles in `tiles/` (z11-14, bbox 9.34,46.68,10.56,47.68 = Bodensee to Davos, St. Gallen to Reutte, user's area 23 Dec 2026; 561 MB, 4992 tiles) + `tiles/manifest.json`; the app uses them where listed, AWS elsewhere.
  App zooms by distance: z14 < 4 km, z13 < 10 km, z12 < 20 km, z11 beyond (slopes come from 2 tile pixels;
  keep them near the 1/8° screen pixel). Ray step d*0.004. Render ~2.5 s on a laptop. Tap info names the source resolution.
  Rebuild: `.venv/bin/python scripts/build_tiles.py "data/raw/DTM Germany 20m v3b by Sonny.tif" "data/raw/DTM Switzerland 10m v2 by Sonny.tif" "data/raw/DTM Austria 10m v2 by Sonny.tif" --bbox 9.34,46.68,10.56,47.68 --zooms 11-14 --out tiles.new` (~4 min), then swap tiles.new -> tiles.
  Switzerland file includes Liechtenstein (checked: Vaduz 456 m). Outside DE/CH/AT (Italy corner) partly covered tiles are filled from AWS.
  A full Austrian-Alps build (9.53,46.37,16.20,47.95, ~35k tiles, ~4 GB, ~75 min) was started and stopped by the user (23 Dec 2026).
  Then the peak list: `.venv/bin/python scripts/build_peaks.py` (Overpass, tile bbox + 25 km -> tiles/peaks.json, 5390 peaks, 227 kB).
  The app takes peak names from it when the 25 km view circle lies inside; elsewhere Overpass (overpass-api.de, then
  the maps.mail.ru mirror, 20 s timeout each), then names stored from earlier answers. Public Overpass is often down (406/502).
  Test: `.venv/bin/python scripts/test_build_tiles.py`. Sources are listed lowest priority first; edges are trimmed to avoid seams.
  Upsampling uses cubic: bilinear made slope-class borders step along the 20 m source grid.
  Georeferencing checked: DE and AT LiDAR agree within ~2 m in their overlap (GDAL default PixelIsPoint handling is right);
  AWS tiles sit ~10-13 m off in Germany, so sharp summits differ.
  Ray steps start at 8 m, every 3 m near the viewer: coarser steps turned close, sharp terrain into blocks.

## Tests
- Work test-first (user, 24 Dec 2026): 1. write a test and see it fail for the expected reason, 2. write the code that makes it
  pass, 3. clean up with the tests green. For a bug, the failing test reproduces it first.
- Logic goes into Vitest (tests/unit); Playwright (tests/e2e) is only for a few flows through the real page.
- Fixed test data only, never live data: tests/fixtures (bulletin, regions, peaks), synthetic terrain in tests/support/terrain.js.
  e2e tests import `test` from tests/e2e/test-data.js: fixed clock (15 Jan 2026), all requests answered locally, own tiles/ ignored;
  a request without test data fails the test.
- `js/risk.js`: Munter and SLABS (munter, slabs, slope windows per tile), pure calculation without page, network or storage; index.html
  passes bulletin and tile heights in (munterAt, slabsAt). tests/fixtures/risk-results.json records 200 results; after an intended
  change `UPDATE_RISK=1 npm run test:unit` and check the diff. Table 1 of the SLABS paper is a test.
  A new js file must also go into sw.js SHELL_FILES (bump VERSION); tests/unit/shell.test.js checks this.
- Unit tests run the inline script of index.html up to `const cv=$('c')` (tests/support/app-logic.js): keep logic above that line.
- Setup: `npm ci && npx playwright install chromium`, plus `.venv` for Python (see Next tasks 1, Tooling).
  Run: `npm test` (all), `npm run test:unit`, `npm run test:watch`, `npm run test:e2e`, `npm run test:python`.
- GitHub Action .github/workflows/tests.yml runs all three on every push. `scripts/deploy.sh` needs a passed run
  for the current commit (asks `gh`, must be logged in); `--tiles` copies only data and is not checked.

## Hosting
- Docker image local/slopefinder:1 = nginx-unprivileged + index.html + js/ + deploy/*.conf; tiles bind-mounted from ./tiles (data, no rebuild).
  nginx: no-cache for index/sw.js/js/manifests (PWA), tiles 1 day. Traefik labels in docker-compose.yml, settings in .env.
- tiles/ and data/raw/ are not in git (generated / 3.1 GB): keep a backup of data/raw.
- Deploy: `scripts/deploy.sh` after committing, pushing and passed tests on GitHub (refuses otherwise): server git pull, rsync tiles/,
  docker compose up -d --build. Server and folder come from scripts/deploy.local (not in git, see deploy.local.example).
- Server details (host, paths, keys, conventions): CLAUDE.local.md (not in git).

## Data
- Elevation now: AWS Terrain Tiles, terrarium encoding, https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png
  Coarse, so slopes are smoothed. Its sources need attribution too: https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- No bulletin for Switzerland/Liechtenstein yet (only DE-BY, AT-07, AT-08): there the chip says 'Kein gültiger Lagebericht' and the
  rating layers show all steep slopes. SLF bulletins would be the next step.
- Bulletin: https://static.avalanche.report/eaws_bulletins/{day}/{day}-{DE-BY|AT-07|AT-08}.de.json (without .de = English)
  File {day} covers the previous afternoon to the afternoon of {day}; check validTime.
- Regions: https://regions.avalanches.org/micro-regions/{code}_micro-regions.geojson.json

## Next tasks
1. Replace elevation with Sonny's LiDAR DTM (https://sonny.4lima.de/). Done for Oberstdorf; files in data/raw/ (AT 10 m UTM33, DE 20 m UTM32).
   Austria/Switzerland have 10 m, Germany is coarser there; for Bavaria consider the official 1 m DGM (CC BY 4.0).
   Decided (21 Dec 2026): use Sonny's ~20 m data for Germany for now; Bavarian DGM1 (geodaten.bayern.de/opengeodata) later.
   Tiles: zoom 11-14 for ~20x20 km around Oberstdorf (app renders only to 25 km, AWS beyond). German part at z14 is upsampled (no extra detail).
   Pipeline: scripts/build_tiles.py (rasterio: clip sources, reproject per tile to EPSG:3857, terrarium PNG).
   Tooling: project venv `.venv`, Python 3.12 as in CI (uv venv --python 3.12 .venv; uv pip install --python .venv/bin/python -r requirements.txt). rasterio wheels bundle GDAL, no Homebrew GDAL.
   Show attribution in the app: "Digital LiDAR-Terrain Models of Europe (Version 25). Collected and resampled by Sonny. CC BY 4.0"
2. PWA: done 22 Dec 2026, tested end to end (live site, network blocked). manifest.webmanifest, icons, sw.js:
   app shell network-first (4 s, then cache); tiles cache-first (tiles-saved for areas, tiles-runtime capped 1500);
   region outlines network-first. Bulletins and peak names are NOT cached by the SW: the page keeps whole bulletin files
   per service (localStorage 'bulletins:<code>', with fetchedAt) and peaks ('peaks'), so offline it shows 'Stand vor X h'.
   Expired stored bulletin: shown with warning, never filters (all steep slopes). Missing tiles: coarser zoom or gap + warning;
   unknown slope is never drawn as uncoloured terrain. Offline areas: now 'Offline-Felder' on the map (see above).
   Bump VERSION in sw.js when the shell file list changes.
3. Skitourenguru terrain hazard map (ATHM): private, non-commercial use; republication needs consent. No file obtained yet.
   Not needed for the 'Günstig / ungünstig' layer (22 Dec 2026), which uses only the published rules and our own DTM.

## Safety rules for changes
- Without a valid bulletin, show all steep slopes. Missing elevation data is never drawn as uncoloured terrain.
- The bulletin text can name dangers that are missing from the problem list (e.g. old snow), so keep the full text reachable.
- Not covered: runout zones, local wind slabs, snowpack. Treeline is assumed as 1600 m (lower bound) / 1900 m (upper bound).
