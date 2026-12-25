import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { loadApp } from '../support/app-logic.js';
import { terrariumPng } from '../support/terrain.js';

// One z14 tile that is an even slope of 38°, rising to the east, so it faces west.
const LAT = 47.5, LON = 10.45, SLOPE = 38, Z = 14;
const metresPerPixel = 40075016 * Math.cos(LAT * Math.PI / 180) / (256 * 2 ** Z);
const png = terrariumPng(px => 3000 + (px - 128) * metresPerPixel * Math.tan(SLOPE * Math.PI / 180));

let run;
beforeAll(async () => {
  run = loadApp({ fetch: async () => new Response(png) });
  await run(`var [tx,ty]=tileXY(${LAT},${LON},${Z}).map(Math.floor); loadTile(${Z},tx,ty)`);
  const bulletin = readFileSync(new URL('../fixtures/bulletin.json', import.meta.url), 'utf8');
  // measure in the middle of the tile: its neighbours are missing
  run(`var b=${bulletin}.bulletins[0]; bulletin={b};
    var lat=Math.atan(Math.sinh(Math.PI*(1-2*(ty+.5)/2**${Z})))*180/Math.PI, lon=(tx+.5)/2**${Z}*360-180`);
});

test('decodes the tile and measures slope and aspect', () => {
  expect(Math.abs(run(`elev(lat,lon,${Z})`) - 3000)).toBeLessThan(5);
  const t = run(`terrain(lat,lon,${Z})`);
  expect(t.slope).toBeCloseTo(SLOPE, 1);
  expect(t.aspect).toBeCloseTo(270, 1);
});

test('missing elevation data gives an unknown slope, not a flat one', () => {
  expect(run(`terrain(lat+1,lon,${Z}).slope`)).toBeNaN();
  expect(run(`elevBest(lat+1,lon,${Z}).z`)).toBe(-1);
});

// The bulletin says level 2; limit = 50° - 5° x level, beginners 5° stricter, grenzwertig within 5° below.
describe('rating of the 38° slope', () => {
  const rate = (aspect, beginner) => run(`munterAt(lat,lon,${Z},3000,${aspect},${beginner})`);

  test.each([
    ['experienced, critical aspect', 0, false, 40, 'grenzwertig'],
    ['beginner, critical aspect', 0, true, 35, 'ungünstig'],
    ['experienced, other aspect (one level lower)', 180, false, 45, 'günstig'],
    ['beginner, other aspect (one level lower)', 180, true, 40, 'grenzwertig'],
  ])('%s', (_, aspect, beginner, limit, name) => {
    const r = rate(aspect, beginner);
    expect(r.limit).toBeCloseTo(limit, 1);
    expect(r.msa).toBeCloseTo(SLOPE, 0);
    expect(run(`RATING_NAME[${r.cls}]`)).toBe(name);
  });
});

test('SLABS info gives the multiple of the average risk, without the Munter terms', () => {
  const text = run(`ratingText(slabsAt(lat,lon,${Z},3000,0))`);
  expect(text).toMatch(/^SLABS: [\d.,]+× Durchschnittsrisiko, Stufe 2,/);
  expect(text).not.toMatch(/günstig|grenzwertig|von 3/);
  expect(run(`ratingText(munterAt(lat,lon,${Z},3000,0,false))`)).toMatch(/^grenzwertig \(1,6 von 3\)/);
});

test('SLABS colours in three fixed steps, the Munter layers in a continuous ramp', () => {
  const colour = rt => run(`colour({slope:38,aspect:0},3000,0,${JSON.stringify(rt)},true,[])[2]`);
  const slabs = (cls, risk) => colour({ slabs: true, cls, risk });
  expect(slabs(2, 1.1)).toEqual(slabs(2, 1.9));
  const steps = [slabs(1, .5), slabs(2, 1.5), slabs(3, 2.5)];
  expect(new Set(steps.map(String)).size).toBe(3);
  expect(steps[0][1]).toBeGreaterThan(steps[0][0]); // green
  expect(steps[2][0]).toBeGreaterThan(steps[2][1]); // red
  expect(colour({ cls: 2, risk: 1.1 })).not.toEqual(colour({ cls: 2, risk: 1.9 }));
});
