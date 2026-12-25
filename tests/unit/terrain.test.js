import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { elev, elevBest, loadTile, maxSlopeAt, msa40At, terrain } from '../../js/terrain.js';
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

test('slope of the surroundings, for Munter and SLABS', () => {
  expect(maxSlopeAt(LAT, LON, Z, 20)).toBeCloseTo(SLOPE, 0);
  expect(Math.floor(msa40At(LAT, LON, Z))).toBe(SLOPE); // counted in 1° bins
});

test('missing elevation data gives an unknown slope, not a flat one', () => {
  expect(terrain(LAT + 1, LON, Z).slope).toBeNaN();
  expect(elevBest(LAT + 1, LON, Z).z).toBe(-1);
});
