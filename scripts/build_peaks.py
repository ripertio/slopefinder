#!/usr/bin/env python3
"""Write named peaks for the tile area to tiles/peaks.json, so the app needs no live Overpass query there.

Area: the bbox in tiles/manifest.json plus a margin (default 25 km, the panorama's view distance).
Data: OpenStreetMap via Overpass (several endpoints, first that answers wins). ODbL: the app credits
"© OpenStreetMap-Mitwirkende".

Run after build_tiles.py:  .venv/bin/python scripts/build_peaks.py
"""
import argparse
import json
import math
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
]


def query(q):
    errors = []
    for url in ENDPOINTS:
        req = urllib.request.Request(url, data=urllib.parse.urlencode({'data': q}).encode(),
                                     headers={'User-Agent': 'slopefinder-build/1'})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r), url
        except Exception as e:  # HTTP errors, timeouts, bad JSON
            errors.append(f'{url}: {e}')
    raise SystemExit('no Overpass endpoint answered:\n  ' + '\n  '.join(errors))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--tiles', default='tiles', help='tile directory with manifest.json (default tiles)')
    ap.add_argument('--margin-km', type=float, default=25)
    args = ap.parse_args()

    west, south, east, north = json.loads((Path(args.tiles) / 'manifest.json').read_text())['bbox']
    dlat = args.margin_km / 110.574
    dlon = args.margin_km / (111.320 * math.cos(math.radians((south + north) / 2)))
    bbox = [round(v, 4) for v in (west - dlon, south - dlat, east + dlon, north + dlat)]
    q = f'[out:json][timeout:90];node[natural=peak][name]({bbox[1]},{bbox[0]},{bbox[3]},{bbox[2]});out;'
    data, source = query(q)

    peaks = []
    for n in data['elements']:
        try:
            ele = round(float(n['tags'].get('ele', '').replace(',', '.').split()[0]))
        except (ValueError, IndexError):
            ele = 0  # app falls back to the terrain height
        peaks.append([n['tags']['name'], round(n['lat'], 6), round(n['lon'], 6), ele])
    peaks.sort(key=lambda p: -p[3])

    out = Path(args.tiles) / 'peaks.json'
    out.write_text(json.dumps({
        'generated': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'source': '© OpenStreetMap contributors, ODbL',
        'bbox': bbox,  # west, south, east, north
        'peaks': peaks,  # [name, lat, lon, ele (0 = unknown)]
    }, ensure_ascii=False, separators=(',', ':')))
    print(f'{len(peaks)} peaks from {source} -> {out} ({out.stat().st_size / 1e3:.0f} kB)')


if __name__ == '__main__':
    sys.exit(main())
