#!/usr/bin/env python3
"""Checks build_tiles.py against a synthetic mountain with known heights and slopes.

Two overlapping sources like the real setup: a ~20 m grid in EPSG:4326
(the German part) and a 10 m grid in MGI / Austria GK West (EPSG:31254).
Run: .venv/bin/python scripts/test_build_tiles.py
"""
import math
import sys
import tempfile
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import transform

sys.path.insert(0, str(Path(__file__).parent))
import build_tiles as bt  # noqa: E402

LAT0, LON0 = 47.41, 10.28


def height(lon, lat):
    """1500 m plateau, 900 m Gaussian peak (sigma 2 km), slopes up to ~15 deg."""
    dx = (np.asarray(lon) - LON0) * 111320 * math.cos(math.radians(LAT0))
    dy = (np.asarray(lat) - LAT0) * 110574
    return 1500 + 900 * np.exp(-(dx ** 2 + dy ** 2) / (2 * 2000.0 ** 2))


def write_geographic(path, w, s, e, n, step_deg_x, step_deg_y):
    cols, rows = round((e - w) / step_deg_x), round((n - s) / step_deg_y)
    lon = w + (np.arange(cols) + .5) * (e - w) / cols
    lat = n - (np.arange(rows) + .5) * (n - s) / rows
    data = height(*np.meshgrid(lon, lat)).astype(np.float32)
    with rasterio.open(path, 'w', driver='GTiff', width=cols, height=rows, count=1,
                       dtype='float32', crs='EPSG:4326', nodata=-9999,
                       transform=from_bounds(w, s, e, n, cols, rows)) as ds:
        ds.write(data, 1)


def write_projected(path, crs, w, s, e, n, step):
    (x0, x1), (y0, y1) = transform('EPSG:4326', crs, [w, e], [s, n])
    cols, rows = round((x1 - x0) / step), round((y1 - y0) / step)
    xs = x0 + (np.arange(cols) + .5) * step
    ys = y1 - (np.arange(rows) + .5) * step
    gx, gy = np.meshgrid(xs, ys)
    lon, lat = transform(crs, 'EPSG:4326', gx.ravel(), gy.ravel())
    data = height(lon, lat).reshape(rows, cols).astype(np.float32)
    with rasterio.open(path, 'w', driver='GTiff', width=cols, height=rows, count=1,
                       dtype='float32', crs=crs, nodata=-9999,
                       transform=from_bounds(x0, y1 - rows * step, x0 + cols * step, y1, cols, rows)) as ds:
        ds.write(data, 1)


def pixel_lonlat(z, x, y):
    l, b, r, t = bt.tile_bounds(z, x, y)
    px = (np.arange(bt.SIZE) + .5) / bt.SIZE
    mx, my = np.meshgrid(l + px * (r - l), t - px * (t - b))
    lon = mx / bt.ORIGIN * 180
    lat = np.degrees(2 * np.arctan(np.exp(my / bt.ORIGIN * math.pi)) - math.pi / 2)
    return lon, lat


def slope_deg(h, res):
    gy, gx = np.gradient(h, res)
    return np.degrees(np.arctan(np.hypot(gx, gy)))


def main():
    # Encoding round trip: terrarium keeps 1/256 m.
    h = np.array([[-12.3, 0, 812.5, 2645.37, 4807.9]], np.float32)
    assert np.abs(bt.decode(bt.encode(h)) - h).max() < 1 / 256 + 1e-3, 'encode/decode'

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        (tmp / 'de').mkdir(); (tmp / 'at').mkdir()
        write_geographic(tmp / 'de' / 'de20.tif', 10.10, 47.30, 10.40, 47.52, 0.00026, 0.00018)
        write_projected(tmp / 'at' / 'at10.tif', 'EPSG:31254', 10.22, 47.28, 10.46, 47.46, 10)

        m = bt.main([str(tmp / 'de'), str(tmp / 'at'), '--center', f'{LAT0},{LON0}',
                     '--radius-km', '6', '--zooms', '11-14', '--no-fallback', '--out', str(tmp / 'tiles')])

        assert m['tiles'], 'no tiles written'
        worst_h = worst_s = 0.0
        for key in m['tiles']:
            z, x, y = map(int, key.split('/'))
            got = bt.decode(np.asarray(Image.open(tmp / 'tiles' / f'{key}.png').convert('RGB')))
            want = height(*pixel_lonlat(z, x, y))
            worst_h = max(worst_h, float(np.abs(got - want).max()))
            if z == 14:
                res = bt.ground_res(z, LAT0)
                inner = (slice(2, -2), slice(2, -2))
                worst_s = max(worst_s, float(np.abs(slope_deg(got, res) - slope_deg(want, res))[inner].max()))
        print(f'max height error {worst_h:.2f} m, max z14 slope error {worst_s:.2f} deg')
        # average resampling at z11/z12 smooths the peak a little: allow 3 m
        assert worst_h < 3.0, worst_h
        assert worst_s < 0.5, worst_s
        # both sources must have been used somewhere
        assert any(t['res_m'] > 15 for t in m['tiles'].values()), 'DE source unused'
        assert any(abs(t['res_m'] - 10) < 0.5 for t in m['tiles'].values()), 'AT source unused'
    print('ok')


if __name__ == '__main__':
    main()
