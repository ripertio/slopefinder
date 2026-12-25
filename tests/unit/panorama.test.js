import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { colour, munterAt, RATING_NAME, ratingText, slabsAt } from '../../js/panorama.js';
import { loadTile } from '../../js/terrain.js';
import { LAT, LON, SLOPE, Z, slopeTile, TILE } from '../support/slope-tile.js';

const { bulletins: [b] } = JSON.parse(readFileSync(new URL('../fixtures/bulletin.json', import.meta.url), 'utf8'));
beforeAll(async () => {
  vi.stubGlobal('fetch', async () => new Response(slopeTile));
  await loadTile(...TILE);
});
afterAll(() => vi.unstubAllGlobals());

// The bulletin says level 2; limit = 50° - 5° x level, beginners 5° stricter, grenzwertig within 5° below.
describe('rating of the 38° slope', () => {
  const rate = (aspect, beginner) => munterAt(b, LAT, LON, Z, 3000, aspect, beginner);

  test.each([
    ['experienced, critical aspect', 0, false, 40, 'grenzwertig'],
    ['beginner, critical aspect', 0, true, 35, 'ungünstig'],
    ['experienced, other aspect (one level lower)', 180, false, 45, 'günstig'],
    ['beginner, other aspect (one level lower)', 180, true, 40, 'grenzwertig'],
  ])('%s', (_, aspect, beginner, limit, name) => {
    const r = rate(aspect, beginner);
    expect(r.limit).toBeCloseTo(limit, 1);
    expect(r.msa).toBeCloseTo(SLOPE, 0);
    expect(RATING_NAME[r.cls]).toBe(name);
  });
});

test('SLABS info gives the multiple of the average risk, without the Munter terms', () => {
  const text = ratingText(slabsAt(b, LAT, LON, Z, 3000, 0));
  expect(text).toMatch(/^SLABS: [\d.,]+× Durchschnittsrisiko, Stufe 2,/);
  expect(text).not.toMatch(/günstig|grenzwertig|von 3/);
  expect(ratingText(munterAt(b, LAT, LON, Z, 3000, 0, false))).toMatch(/^grenzwertig \(1,6 von 3\)/);
});

test('SLABS colours in three fixed steps, the Munter layers in a continuous ramp', () => {
  const rated = rt => colour({ slope: 38, aspect: 0 }, 3000, 0, rt, true, { mode: 'slope' }, null)[2];
  const slabs = (cls, risk) => rated({ slabs: true, cls, risk });
  expect(slabs(2, 1.1)).toEqual(slabs(2, 1.9));
  const steps = [slabs(1, .5), slabs(2, 1.5), slabs(3, 2.5)];
  expect(new Set(steps.map(String)).size).toBe(3);
  expect(steps[0][1]).toBeGreaterThan(steps[0][0]); // green
  expect(steps[2][0]).toBeGreaterThan(steps[2][1]); // red
  expect(rated({ cls: 2, risk: 1.1 })).not.toEqual(rated({ cls: 2, risk: 1.9 }));
});

describe('without a usable bulletin all steep slopes are coloured', () => {
  // [slope colours, bare relief, rating layer] for a south slope, which the bulletin does not name
  const colours = bulletin =>
    colour({ slope: 38, aspect: 180 }, 2000, 0, null, true, { mode: 'bulletin' }, bulletin);

  test('no bulletin', () => {
    const [slopes, relief, rating] = colours(null);
    expect(slopes).not.toEqual(relief);
    expect(rating).not.toEqual(relief);
  });

  test('with one, the hotspot filter leaves that slope uncoloured', () => {
    const [slopes, relief] = colours({ b });
    expect(slopes).toEqual(relief);
  });
});
