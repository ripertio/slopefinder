import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { colour, grmAt, ratingText, slabsAt, snowcardAt } from '../../js/panorama.js';
import { loadTile } from '../../js/terrain.js';
import { LAT, LON, Z, slopeTile, TILE } from '../support/slope-tile.js';

const { bulletins: [b] } = JSON.parse(readFileSync(new URL('../fixtures/bulletin.json', import.meta.url), 'utf8'));
beforeAll(async () => {
  vi.stubGlobal('fetch', async () => new Response(slopeTile));
  await loadTile(...TILE);
});
afterAll(() => vi.unstubAllGlobals());

// tile: 38° slope; bulletin: level 2, critical NW-E above 1600 m
test('tap text says method, result and what it is based on', () => {
  const at = (rate, aspect) => ratingText(rate(b, LAT, LON, Z, 3000, aspect));
  expect(at(grmAt, 0)).toBe('GRM: erhöhtes Risiko, Stufe 2, kritische Lage, steilste Stelle im Umkreis von 20 m 38° (erhöht ab 35°, hoch ab 40°)');
  expect(at(grmAt, 180)).toBe('GRM: tiefes Risiko, Stufe 1 statt 2, keine kritische Lage, steilste Stelle im Umkreis von 20 m 38° (erhöht ab 40°, hoch ab 45°)');
  expect(at(snowcardAt, 0)).toBe('SnowCard: Orange, Stufe 2, ungünstig, steilste Stelle im Umkreis von 40 m 38°');
  const level3 = { ...b, dangerRatings: [{ mainValue: 'considerable' }] };
  expect(ratingText(grmAt(level3, LAT, LON, Z, 3000, 0))).toContain('steilste Stelle im Umkreis von 70 m 38°');
  expect(at(slabsAt, 0)).toMatch(/^SLABS: [\d.,]+× Durchschnittsrisiko, Stufe 2, Hangneigung \(85 % im Hangbereich\) 38°,.* kritische Expositionen 0 %$/); // the slope faces west
  expect(ratingText({ method: 'snowcard', cls: 0, level: 2, critical: true, r: 40, deg: 20 })).toContain('unter 27° nicht bewertet');
  expect(ratingText({ method: 'snowcard', cls: 2, level: 1, critical: false, r: 20, deg: 45 })).toContain('über 42° endet die Grafik');
  expect(ratingText({ stop: true, level: 5 })).toBe('Stufe 5: Verzicht');
  expect(ratingText({ method: 'grm', cls: 0, unknown: true })).toContain('Höhendaten fehlen');
});

test('missing elevation data nearby: steep slopes stay coloured, never green', () => {
  const rt = { method: 'grm', cls: 0, unknown: true };
  const [slopes, , rated] = colour({ slope: 38, aspect: 0 }, 3000, 0, rt, true, { mode: 'slope' }, null);
  expect(rated).toEqual(slopes);
});

test('SnowCard under 27° stays grey', () => {
  const [, relief, rated] = colour({ slope: 20, aspect: 0 }, 3000, 0, { method: 'snowcard', cls: 0, value: 0 }, true, { mode: 'slope' }, null);
  expect(rated).toEqual(relief);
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
