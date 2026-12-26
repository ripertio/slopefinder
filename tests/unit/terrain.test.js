import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { clearTiles, elev, elevBest, loadTile, slopeAreaAt, steepestAt, terrain } from '../../js/terrain.js';
import { LAT, LON, SLOPE, Z, slopeTile, TILE } from '../support/slope-tile.js';
import { terrariumPng } from '../support/terrain.js';

beforeAll(async () => {
  vi.stubGlobal('fetch', async () => new Response(slopeTile));
  await loadTile(...TILE);
});
afterAll(() => vi.unstubAllGlobals());

test('decodes the tile and measures slope and aspect', () => {
  expect(Math.abs(elev(LAT, LON, Z) - 3000)).toBeLessThan(5);
  const t = terrain(LAT, LON, Z);
  expect(t.slope).toBeCloseTo(SLOPE, 1);
  expect(t.aspect).toBeCloseTo(270, 1);
});

test('slope of the surroundings, for the risk methods', () => {
  expect(steepestAt(LAT, LON, Z, 20)).toMatchObject({ gap: false });
  expect(steepestAt(LAT, LON, Z, 20).deg).toBeCloseTo(SLOPE, 0);
  expect(steepestAt(LAT, LON, Z, 150, true).deg).toBeCloseTo(SLOPE, 0);
  const area = slopeAreaAt(LAT, LON, Z);
  expect(Math.abs(area.msa - SLOPE)).toBeLessThan(.3); // counted in 0.25° bins
  expect(area.gap).toBe(false);
  expect(area.sectors.indexOf(Math.max(...area.sectors))).toBe(6); // faces west
});

test('at the edge of the fine tiles the coarser ones complete the search area', async () => {
  const [, x, y] = TILE, west = LON - .49 * 360 / 2 ** Z; // 7 m from the edge, the fine neighbour is missing
  expect(steepestAt(LAT, west, Z, 20).gap).toBe(true);
  expect(slopeAreaAt(LAT, west, Z).gap).toBe(true);
  for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) await loadTile(Z - 1, (x >> 1) + i, (y >> 1) + j);
  expect(steepestAt(LAT, west, Z, 20).gap).toBe(false);
  expect(steepestAt(LAT, west, Z, 20).deg).toBeGreaterThanOrEqual(SLOPE - .5); // the fine data still counts
  expect(slopeAreaAt(LAT, west, Z).gap).toBe(false);
});

test('missing elevation data gives an unknown slope, not a flat one', () => {
  expect(terrain(LAT + 1, LON, Z).slope).toBeNaN();
  expect(elevBest(LAT + 1, LON, Z).z).toBe(-1);
});

// heights are read through the tile used last: it must never be an outdated one
describe('heights after a change of the loaded tiles', () => {
  const at = () => elev(LAT, LON, Z), serve = height => vi.stubGlobal('fetch', async () => new Response(terrariumPng(() => height)));
  test('a tile that was missing is used as soon as it is loaded', async () => {
    clearTiles();
    expect(at()).toBeNaN();
    serve(1000); await loadTile(...TILE);
    expect(at()).toBe(1000);
  });
  test('removed tiles are gone, tiles loaded again are the new ones', async () => {
    expect(at()).toBe(1000);
    clearTiles();
    expect(at()).toBeNaN();
    serve(1000); await loadTile(...TILE); expect(at()).toBe(1000);
    clearTiles();
    serve(2000); await loadTile(...TILE);
    expect(at()).toBe(2000);
  });
  test('neighbouring tiles and other zooms do not get mixed up', async () => {
    clearTiles();
    const [z, x, y] = TILE, step = 360 / 2 ** Z;
    for (const [tile, h] of [[[z, x, y], 1000], [[z, x + 1, y], 1100], [[z, x, y + 1], 1200], [[z - 1, x >> 1, y >> 1], 1300]]) { serve(h); await loadTile(...tile); }
    const south = LAT - step * Math.cos(LAT * Math.PI / 180);
    for (let i = 0; i < 2; i++) expect([elev(LAT, LON, z), elev(LAT, LON + step, z), elev(LAT, LON, z), elev(south, LON, z), elev(LAT, LON, z - 1), elev(LAT, LON, z)])
      .toEqual([1000, 1100, 1000, 1200, 1300, 1000]);
    expect(elev(LAT, LON + step / 2, z)).toBeCloseTo(1050, 5); // on the border: from both tiles
  });
});
