import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { RR_AOF, RR_DL, levelAt, limitMunter, maxSlopeTile, msa40Tile, munter, s1, s2, slabs } from '../../js/risk.js';

const { bulletins: [bulletin] } = JSON.parse(readFileSync(new URL('../fixtures/bulletin.json', import.meta.url), 'utf8'));

// Degraeuwe et al. 2024, Table 1: risk ratio between two values of a covariate, given with one decimal.
describe('SLABS factors against Table 1 of the paper', () => {
  test.each([
    ['MSA40', 25, 20, 2.9], ['MSA40', 30, 25, 3.3], ['MSA40', 35, 30, 4.9],
    ['MSA40', 40, 35, 3.2], ['MSA40', 45, 40, 1.4], ['MSA40', 50, 45, 1.0],
    ['DCE', 0, -500, 5.3], ['DCE', 500, 0, 2.7], ['DCE', 1000, 500, 1.1],
  ])('%s %d to %d: %d', (covariate, value, ref, rr) => {
    const s = covariate === 'MSA40' ? s1 : s2;
    expect(+Math.exp(s(value) - s(ref)).toFixed(1)).toBe(rr);
  });

  test('danger level (continuous) and aspect', () => {
    expect(RR_DL).toBe(4.3);
    expect(RR_AOF).toBe(3.4);
  });

  test('the factors arrive in the result', () => {
    const at = (aspect, mainValue) => slabs({
      bulletin: { ...bulletin, dangerRatings: [{ mainValue }] }, h: 3000, aspect, msa40: () => 35 }).rr;
    expect(at(0, 'considerable') / at(0, 'moderate')).toBeCloseTo(4.3, 6);
    expect(at(0, 'moderate') / at(180, 'moderate')).toBeCloseTo(3.4, 6);
  });
});

test('Munter limits: 50° - 5° x level, beginners 5° stricter', () => {
  expect([1, 2, 3, 4].map(l => limitMunter(l, false))).toEqual([45, 40, 35, 30]);
  expect([1, 2, 3, 4].map(l => limitMunter(l, true))).toEqual([40, 35, 30, 25]);
});

test('the danger level can depend on elevation', () => {
  const split = { dangerRatings: [{ mainValue: 'low', elevation: { upperBound: '2000' } },
    { mainValue: 'considerable', elevation: { lowerBound: '2000' } }] };
  expect(levelAt(split, 1999)).toBe(1);
  expect(levelAt(split, 2000)).toBe(3);
});

test('without a danger level there is no rating', () => {
  const place = { bulletin: { dangerRatings: [] }, h: 2500, aspect: 0, maxSlope: () => 40, msa40: () => 40 };
  expect(munter(place)).toBe(null);
  expect(slabs(place)).toBe(null);
});

test('slope tiles need only a height lookup; a missing neighbour tile is ignored', () => {
  const plane = new Float32Array(65536).map((_, i) => (i & 255) * 6.4); // about 45° in a z14 tile at 47.5°
  const heights = (z, x, y) => x === 8667 && y === 5744 ? plane : undefined;
  const middle = 128 * 256 + 128;
  const steepest = maxSlopeTile(heights, 14, 8667, 5744, 20)[middle];
  expect(steepest).toBeGreaterThan(43);
  expect(steepest).toBeLessThan(46);
  expect(msa40Tile(heights, 14, 8667, 5744)[middle]).toBeCloseTo(steepest, 0);
});

test('js/risk.js does not touch the page', () => {
  const code = readFileSync(new URL('../../js/risk.js', import.meta.url), 'utf8').replace(/\/\/.*/g, '');
  expect(code).not.toMatch(/\b(document|window|localStorage|fetch|import)\b|\$\(/);
});
