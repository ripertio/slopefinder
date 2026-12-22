#!/usr/bin/env python3
"""Build terrarium PNG elevation tiles from local DTM files.

Reads any GDAL raster (GeoTIFF, .hgt, ...) in any CRS, reprojects it per tile to
Web Mercator (EPSG:3857) and writes {out}/{z}/{x}/{y}.png in the same terrarium
encoding as the AWS Terrain Tiles, plus {out}/manifest.json.

Sources are given as directories or files, lowest priority first: where they
overlap, later sources win (e.g. sonny first, a finer DGM later).

Tiles that no source touches are not written (the app keeps using AWS there).
Tiles that are only partly covered are filled from the AWS tile of the same
key, unless --no-fallback is given; then they are skipped as well.

Example:
  .venv/bin/python scripts/build_tiles.py data/raw/sonny \
      --center 47.41,10.28 --radius-km 10 --zooms 11-14 --out tiles
"""
import argparse
import io
import json
import math
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
import rasterio.errors
import rasterio.windows
from rasterio.crs import CRS
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform_bounds

ORIGIN = 20037508.342789244  # half the Web Mercator world width in m
WEB = CRS.from_epsg(3857)
AWS = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
RASTER_SUFFIXES = {'.tif', '.tiff', '.hgt', '.vrt', '.asc', '.img', '.dem'}
MIN_VALID = -500.0  # anything lower is treated as nodata
SIZE = 256


# --- tile maths -------------------------------------------------------------

def tile_xy(lat, lon, z):
    """Fractional tile coordinates of a point."""
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def tile_bounds(z, x, y):
    """(left, bottom, right, top) of a tile in EPSG:3857 metres."""
    size = 2 * ORIGIN / 2 ** z
    return (-ORIGIN + x * size, ORIGIN - (y + 1) * size,
            -ORIGIN + (x + 1) * size, ORIGIN - y * size)


def tiles_for_bbox(west, south, east, north, z):
    x0, y0 = tile_xy(north, west, z)
    x1, y1 = tile_xy(south, east, z)
    return [(z, x, y) for x in range(int(x0), int(x1) + 1)
            for y in range(int(y0), int(y1) + 1)]


def ground_res(z, lat):
    """Ground metres per tile pixel at latitude lat."""
    return 2 * ORIGIN / 2 ** z / SIZE * math.cos(math.radians(lat))


# --- terrarium encoding -----------------------------------------------------

def encode(h):
    v = np.clip(h.astype(np.float64) + 32768.0, 0, 65535.99)
    r = np.floor(v / 256)
    g = np.floor(v) - r * 256
    b = np.floor((v - np.floor(v)) * 256)
    return np.dstack([r, g, b]).astype(np.uint8)


def decode(rgb):
    rgb = rgb.astype(np.float64)
    return (rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768).astype(np.float32)


# --- sources ----------------------------------------------------------------

class Source:
    """A raster clipped to the work area and held in memory.

    Country-wide files are often stored row by row, which makes per-tile
    reads very slow; clipping once avoids that.
    """

    def __init__(self, path, area):
        self.path = path
        with rasterio.open(path) as full:
            if full.crs is None:
                raise SystemExit(f'{path}: no CRS, cannot place it on the map')
            self.crs, self.nodata = full.crs, full.nodata
            self.res_m = res_metres(full)
            l, b, r, t = transform_bounds(WEB, full.crs, *area, densify_pts=21)
            w = full.window(l, b, r, t)
            c0, r0 = math.floor(w.col_off) - 2, math.floor(w.row_off) - 2  # 2 cells extra
            win = rasterio.windows.Window(c0, r0, math.ceil(w.col_off + w.width) + 2 - c0,
                                          math.ceil(w.row_off + w.height) + 2 - r0)
            try:
                win = win.intersection(rasterio.windows.Window(0, 0, full.width, full.height))
            except rasterio.errors.WindowError:  # no overlap
                win = None
            if win is None or win.width < 2 or win.height < 2:
                self.ds = None
                return
            data = full.read(1, window=win)
            profile = dict(driver='GTiff', width=win.width, height=win.height, count=1,
                           dtype=data.dtype, crs=full.crs, nodata=full.nodata,
                           transform=full.window_transform(win))
        self._mem = MemoryFile()
        self.ds = self._mem.open(**profile)
        self.ds.write(data, 1)
        self.bounds = transform_bounds(self.crs, WEB, *self.ds.bounds, densify_pts=21)

    def touches(self, b):
        l, s, r, t = self.bounds
        return not (r <= b[0] or l >= b[2] or t <= b[1] or s >= b[3])


def res_metres(ds):
    rx, ry = ds.res
    if ds.crs.is_geographic:
        lat = (ds.bounds.bottom + ds.bounds.top) / 2
        return (rx * 111320 * math.cos(math.radians(lat)) + ry * 110574) / 2
    return (rx + ry) / 2 * ds.crs.linear_units_factor[1]


def find_sources(paths, area):
    files = []
    for p in map(Path, paths):
        if p.is_dir():
            files += sorted(f for f in p.rglob('*') if f.suffix.lower() in RASTER_SUFFIXES)
        elif p.exists():
            files.append(p)
        else:
            raise SystemExit(f'{p}: not found')
    if not files:
        raise SystemExit('no raster files found in ' + ', '.join(paths))
    sources = []
    for f in files:
        s = Source(f, area)
        if s.ds is None:
            print(f'source {f}: outside the area, ignored')
        else:
            sources.append(s)
    if not sources:
        raise SystemExit('no source covers the area')
    return sources


# --- one tile ---------------------------------------------------------------

PAD = 8  # extra pixels rendered around each tile, so edge trimming works across tile borders


def shrink(ok, n):
    """Drop n pixels (8-neighbourhood) from the border of the valid area."""
    for _ in range(n):
        p = np.pad(ok, 1, constant_values=True)
        ok = ok & p[:-2, :-2] & p[:-2, 1:-1] & p[:-2, 2:] & p[1:-1, :-2] \
            & p[1:-1, 2:] & p[2:, :-2] & p[2:, 1:-1] & p[2:, 2:]
    return ok


def render_tile(z, x, y, sources, lat):
    """Returns (heights with NaN where no source, list of resolutions used)."""
    b = tile_bounds(z, x, y)
    px = (b[2] - b[0]) / SIZE
    padded = (b[0] - PAD * px, b[1] - PAD * px, b[2] + PAD * px, b[3] + PAD * px)
    n = SIZE + 2 * PAD
    transform = from_bounds(*padded, n, n)
    target = ground_res(z, lat)
    out = np.full((n, n), np.nan, np.float32)
    owner = np.full((n, n), -1, np.int16)  # which source each pixel came from
    for i, s in enumerate(sources):
        if not s.touches(padded):
            continue
        tmp = np.full((n, n), np.nan, np.float32)
        # Coarser output than source: average the cells. Otherwise interpolate with
        # cubic: bilinear keeps the gradient constant per source cell, so slope-class
        # borders come out as steps along the source grid.
        coarser = s.res_m < 0.75 * target
        method = Resampling.average if coarser else Resampling.cubic
        reproject(rasterio.band(s.ds, 1), tmp,
                  src_nodata=s.nodata, dst_transform=transform, dst_crs=WEB,
                  dst_nodata=np.nan, resampling=method)
        ok = np.isfinite(tmp) & (tmp > MIN_VALID)
        # GDAL interpolates edge pixels from fewer neighbours, which leaves a
        # small step where sources meet: trim the kernel reach from the edge
        # (one source cell for average, two for cubic).
        cells = 1 if coarser else 2
        ok = shrink(ok, min(PAD, cells * math.ceil(s.res_m / target) + 1))
        out[ok] = tmp[ok]
        owner[ok] = i
    crop = owner[PAD:-PAD, PAD:-PAD]
    used = [sources[i].res_m for i in np.unique(crop[crop >= 0])]
    return out[PAD:-PAD, PAD:-PAD], used


def fetch_aws(z, x, y):
    with urllib.request.urlopen(AWS.format(z=z, x=x, y=y), timeout=30) as r:
        return decode(np.asarray(Image.open(io.BytesIO(r.read())).convert('RGB')))


# --- main -------------------------------------------------------------------

def parse_zooms(text):
    if '-' in text:
        a, b = map(int, text.split('-'))
        return list(range(a, b + 1))
    return [int(v) for v in text.split(',')]


def parse_area(args):
    if args.bbox:
        return [float(v) for v in args.bbox.split(',')]
    if not args.center:
        raise SystemExit('give --center with --radius-km, or --bbox')
    lat, lon = map(float, args.center.split(','))
    dlat = args.radius_km / 110.574
    dlon = args.radius_km / (111.320 * math.cos(math.radians(lat)))
    return [lon - dlon, lat - dlat, lon + dlon, lat + dlat]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('sources', nargs='+', help='raster files or directories, lowest priority first')
    ap.add_argument('--center', help='lat,lon of the area centre')
    ap.add_argument('--radius-km', type=float, default=10, help='half side of the square area (default 10)')
    ap.add_argument('--bbox', help='west,south,east,north in degrees (instead of --center)')
    ap.add_argument('--zooms', default='11-14', help='e.g. 11-14 or 12,14 (default 11-14)')
    ap.add_argument('--out', default='tiles', help='output directory (default tiles)')
    ap.add_argument('--no-fallback', action='store_true', help='skip partly covered tiles instead of filling from AWS')
    args = ap.parse_args(argv)

    west, south, east, north = parse_area(args)
    lat = (south + north) / 2
    zooms = parse_zooms(args.zooms)
    # Everything any tile (plus its render margin) can reach, in EPSG:3857.
    boxes = [tile_bounds(*t) for z in zooms for t in tiles_for_bbox(west, south, east, north, z)]
    margin = 2 * ORIGIN / 2 ** min(zooms) / SIZE * (PAD + 2)
    area = (min(b[0] for b in boxes) - margin, min(b[1] for b in boxes) - margin,
            max(b[2] for b in boxes) + margin, max(b[3] for b in boxes) + margin)
    sources = find_sources(args.sources, area)
    for s in sources:
        print(f'source {s.path}  {s.ds.crs.to_string()}  ~{s.res_m:.1f} m')

    out = Path(args.out)
    manifest = {
        'generated': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'bbox': [round(v, 5) for v in (west, south, east, north)],
        'zooms': zooms,
        'sources': [{'file': s.path.name, 'res_m': round(s.res_m, 1)} for s in sources],
        'tiles': {},
    }
    stats = {'written': 0, 'filled': 0, 'empty': 0, 'skipped': 0}
    total_bytes = 0

    for z in manifest['zooms']:
        for _, x, y in tiles_for_bbox(west, south, east, north, z):
            h, used = render_tile(z, x, y, sources, lat)
            missing = ~np.isfinite(h)
            if missing.all():
                stats['empty'] += 1
                continue
            fill = float(missing.mean())
            if fill:
                if args.no_fallback:
                    stats['skipped'] += 1
                    continue
                try:
                    h[missing] = fetch_aws(z, x, y)[missing]
                except Exception as e:  # network, 404, ...
                    print(f'  {z}/{x}/{y}: partly covered and AWS fill failed ({e}), skipped', file=sys.stderr)
                    stats['skipped'] += 1
                    continue
                stats['filled'] += 1
            path = out / str(z) / str(x) / f'{y}.png'
            path.parent.mkdir(parents=True, exist_ok=True)
            Image.fromarray(encode(h)).save(path, compress_level=9)
            total_bytes += path.stat().st_size
            stats['written'] += 1
            manifest['tiles'][f'{z}/{x}/{y}'] = {
                'res_m': round(max(used), 1),  # coarsest source in the tile
                'aws_fill': round(fill, 3),
            }
        print(f'z{z}: {sum(1 for k in manifest["tiles"] if k.startswith(f"{z}/"))} tiles')

    out.mkdir(parents=True, exist_ok=True)
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=1))
    print(f'{stats["written"]} tiles, {total_bytes / 1e6:.1f} MB '
          f'({stats["filled"]} partly filled from AWS, {stats["skipped"]} skipped, '
          f'{stats["empty"]} without data)')
    return manifest


if __name__ == '__main__':
    main()
