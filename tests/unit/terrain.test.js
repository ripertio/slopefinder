import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { elev, elevBest, loadTile, slopeAreaAt, steepestAt, terrain } from '../../js/terrain.js';
import { LAT, LON, SLOPE, Z, slopeTile, TILE } from '../support/slope-tile.js';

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
