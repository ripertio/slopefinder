import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { elev, loadArea, loadTile, retryTiles, slopeAreaAt, steepestAt, terrain } from '../../js/terrain.js';
import { grmAt, slabsAt, snowcardAt } from '../../js/panorama.js';
import { terrariumPng } from '../support/terrain.js';
import { LAT, LON, Z, TILE } from '../support/slope-tile.js';

// 20° in the tile, 50° further up in its western neighbour, which is loaded later
const [, X, Y] = TILE, mpp = 40075016 * Math.cos(LAT * Math.PI / 180) / (256 * 2 ** Z), tan = d => Math.tan(d * Math.PI / 180);
const EDGE = LON - (128 - 1.5) / 256 * 360 / 2 ** Z; // second pixel of the tile
const bulletin = { dangerRatings: [{ mainValue: 'moderate' }], avalancheProblems: [], regions: [] };
const rate = () => [grmAt, snowcardAt, slabsAt].map(at => at(bulletin, LAT, EDGE, Z, elev(LAT, EDGE, Z), 90));
beforeAll(() => vi.stubGlobal('fetch', async url => {
  const x = +url.match(/(\d+)\/\d+\.png/)[1];
  return new Response(terrariumPng(px => { const west = (px + (x - X) * 256) * mpp; return 2500 - west * tan(west < 0 ? 50 : 20); }));
}));
afterAll(() => vi.unstubAllGlobals());

test('a missing neighbour tile is no data, not flat ground; with the tile the values are calculated again', async () => {
  await loadTile(Z, X, Y);
  for (const j of [-1, 1]) await loadTile(Z, X, Y + j);
  expect(steepestAt(LAT, EDGE, Z, 20)).toMatchObject({ gap: true });
  expect(steepestAt(LAT, EDGE, Z, 20).deg).toBeCloseTo(20, 0); // the known part only, not averaged with 0°
  expect(slopeAreaAt(LAT, EDGE, Z).gap).toBe(true);
  for (const r of rate()) expect(r, r.method).toMatchObject({ unknown: true, cls: 0 }); // never low risk

  for (const j of [-1, 0, 1]) await loadTile(Z, X - 1, Y + j);
  expect(steepestAt(LAT, EDGE, Z, 20).gap).toBe(false);
  expect(steepestAt(LAT, EDGE, Z, 20).deg).toBeGreaterThan(40);
  for (const r of rate()) { expect(r.unknown, r.method).toBeUndefined(); expect(r.cls, r.method).toBeGreaterThan(1); }
});

test('tiles that failed are asked for again, the others are not', async () => {
  let lost = true, asked = [];
  vi.stubGlobal('fetch', async url => { asked.push(url); return lost && url.includes('/11/') ? new Response('', { status: 503 }) : new Response(terrariumPng(() => 1000)); });
  const missing = await loadArea(46, 8, () => {});
  expect(missing).toBeGreaterThan(0);
  asked = [];
  expect(await retryTiles()).toBe(missing); // still not there
  expect(asked).toHaveLength(missing);
  lost = false;
  expect(await retryTiles()).toBe(0);
  asked = [];
  expect(await retryTiles()).toBe(0);
  expect(asked).toEqual([]);
});
