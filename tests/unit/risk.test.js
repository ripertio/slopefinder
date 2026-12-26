import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { elevationFactor, foldArea, foldTile, grm, levelAt, slabs, slopeAreaTile, slopeForm, slopeFactor, snowcard, steepestInSlope, steepestTile, wholeSlopeTile } from '../../js/risk.js';

const LEVEL = ['', 'low', 'moderate', 'considerable', 'high', 'very_high'];
// core zone: north side above 2000 m
const ZONE = { problemType: 'wind_slab', aspects: ['NW', 'N', 'NE'], elevation: { lowerBound: '2000' } };
const bulletin = (level, problems = [ZONE]) => ({ dangerRatings: [{ mainValue: LEVEL[level] }], avalancheProblems: problems });
const CRITICAL = { h: 3000, aspect: 0 }, OTHER_ASPECT = { h: 3000, aspect: 180 }, TOO_LOW = { h: 1900, aspect: 0 };
const flat = (deg, gap = false) => () => ({ deg, gap });
// an even slope: all cells steeper than 25° face the same way
const area = (msa, aspect = 0, gap = false) => () => ({ msa, gap, sectors: Array.from({ length: 8 }, (_, i) => i === aspect / 45 ? 9 : 0) });
const rateGrm = (level, deg, place = CRITICAL, problems) => grm({ bulletin: bulletin(level, problems), ...place, steepest: flat(deg) });
const rateCard = (level, deg, place = CRITICAL, problems) => snowcard({ bulletin: bulletin(level, problems), ...place, steepest: flat(deg) });
const rateSlabs = (level, msa, place = CRITICAL, problems) => slabs({ bulletin: bulletin(level, problems), ...place, area: area(msa, place.aspect) });

describe('GRM', () => {
  test.each([[1, 40], [2, 35], [3, 30], [4, 25]])('level %d: elevated from %d°, high 5° above', (level, from) => {
    const cls = deg => rateGrm(level, deg).cls;
    expect([from - .1, from, from + 4.9, from + 5].map(cls)).toEqual([1, 2, 2, 3]);
  });
  test.each([['aspect', OTHER_ASPECT], ['elevation', TOO_LOW]])('%s outside the core zone: one level lower, at least 1', (_, place) => {
    expect([1, 2, 3, 4].map(level => rateGrm(level, 30, place).level)).toEqual([1, 1, 2, 3]);
    expect(rateGrm(4, 30, place).cls).toBe(2);
  });
  test('search radius follows the level that is used (whole slope at level 3 is paused)', () => {
    const radius = (level, place) => { let r; grm({ bulletin: bulletin(level), ...place, steepest: (v, whole) => { r = whole ? `slope ${v}` : v; return { deg: 30, gap: false }; } }); return r; };
    expect([1, 2, 3, 4].map(level => radius(level, CRITICAL))).toEqual([20, 20, 70, 100]);
    expect([1, 2, 3, 4].map(level => radius(level, OTHER_ASPECT))).toEqual([20, 20, 20, 70]);
  });
});

describe('SnowCard', () => {
  // start of yellow, orange, red; null: not before the graphic ends at 42°
  test.each([
    ['critical', 1, 34, 38.5, null], ['critical', 2, 32.5, 35, 39], ['critical', 3, 30, 31.5, 34], ['critical', 4, 27, 28, 30],
    ['other', 1, null, null, null], ['other', 2, 38, null, null], ['other', 3, 32, 37, 41], ['other', 4, 27.5, 29, 31],
  ])('%s, level %d: yellow %s, orange %s, red %s', (side, level, ...starts) => {
    const at = deg => rateCard(level, deg, side === 'critical' ? CRITICAL : OTHER_ASPECT);
    starts.forEach((start, i) => {
      if (start === null) return expect(at(42).cls).toBeLessThan(i + 2);
      expect(at(start).cls).toBe(i + 2);
      expect(at(start).value).toBeCloseTo(i + 1, 6);
      if (start > 27) expect(at(start - .1).cls).toBe(i + 1);
    });
    // beyond the end of the graphic: the colour reached, at least yellow
    const reached = starts.filter(v => v !== null).length;
    for (const deg of [42.1, 50, 70]) expect(at(deg).cls).toBe(Math.max(1, reached) + 1);
    expect(at(26.9).cls).toBe(0); // grey
  });
  test('the value for the colour rises without jumps up to 42°', () => {
    for (const place of [CRITICAL, OTHER_ASPECT]) for (const level of [1, 2, 3, 4]) {
      let before = rateCard(level, 27, place).value;
      for (let deg = 27.1; deg <= 42; deg += .1) {
        const { value } = rateCard(level, deg, place);
        expect(value).toBeGreaterThanOrEqual(before - 1e-9);
        expect(value - before).toBeLessThan(.12);
        before = value;
      }
    }
  });
  test('no level is subtracted; search area per level', () => {
    for (const place of [CRITICAL, OTHER_ASPECT]) {
      const seen = [1, 2, 3, 4].map(level => { let r; const { level: used } = snowcard({ bulletin: bulletin(level), ...place, steepest: (v, whole) => { r = whole ? `slope ${v}` : v; return { deg: 30, gap: false }; } }); return [used, r]; });
      expect(seen).toEqual([[1, 20], [2, 40], [3, 70], [4, 100]]);
    }
  });
});

describe('SLABS (Degraeuwe et al. 2024)', () => {
  test.each([[20, 1], [25, 2.9], [30, 9.6], [35, 47], [40, 150], [45, 210], [60, 210]])('f(%d°) = %d', (msa, f) =>
    expect(slopeFactor(msa)).toBeCloseTo(f, 6));
  test.each([[-500, .19], [0, 1], [500, 2.7], [1000, 3], [3000, 3]])('g(%d m) = %d', (dce, g) =>
    expect(Math.abs(elevationFactor(dce) / g - 1)).toBeLessThan(.02));
  test('f is logarithmic in between, g follows the curve of Fig. 2c and keeps falling below -500 m', () => {
    expect(slopeFactor(37.5)).toBeCloseTo(Math.sqrt(47 * 150), 6);
    expect(elevationFactor(250)).toBeGreaterThan(Math.sqrt(2.7));
    expect(elevationFactor(-750)).toBeLessThan(.1);
  });
  // risk ratio between two values of a covariate, one decimal
  test.each([
    ['MSA40', 25, 20, 2.9], ['MSA40', 30, 25, 3.3], ['MSA40', 35, 30, 4.9], ['MSA40', 40, 35, 3.2], ['MSA40', 45, 40, 1.4],
    ['MSA40', 50, 45, 1.0], ['DCE', 0, -500, 5.3], ['DCE', 500, 0, 2.7], ['DCE', 1000, 500, 1.1],
  ])('Table 1: %s %d to %d: %d', (covariate, value, ref, rr) => {
    const s = covariate === 'MSA40' ? slopeFactor : elevationFactor;
    expect(+(s(value) / s(ref)).toFixed(1)).toBe(rr);
  });
  // where the 2.52 and 6.73 lines run in Fig. 3, deep inside the critical elevations (read from the picture)
  test.each([
    [1, 1, 40.0, null], [2, 1, 34.2, 37.5], [3, 1, 29.4, 32.7], [4, 1, 22.9, 27.6],
    [1, 0, null, null], [2, 0, 38.5, null], [3, 0, 33.4, 36.8], [4, 0, 28.6, 31.9],
  ])('Fig. 3, level %d, AOF %d: elevated from %s°, high from %s°', (level, aof, elevated, high) => {
    const starts = [2, 3].map(cls => { for (let m = 20; m <= 50; m += .1) if (rateSlabs(level, m, { h: 3500, aspect: aof ? 0 : 180 }).cls >= cls) return m; return null; });
    [elevated, high].forEach((fig, i) => fig === null ? expect(starts[i]).toBe(null) : expect(Math.abs(starts[i] - fig)).toBeLessThan(.7));
  });
  // near and far below the edge of the core zone, inside the critical aspects (read from the picture)
  test.each([[2, 250, 3, 40.5], [4, -750, 2, 36.8], [4, -750, 3, 43.0], [3, -500, 2, 39.9]])('Fig. 3, level %d, %d m: class %d from %d°', (level, dce, cls, fig) => {
    let m = 20; while (m < 50 && rateSlabs(level, m, { h: 2000 + dce, aspect: 0 }).cls < cls) m += .1;
    expect(Math.abs(m - fig)).toBeLessThan(1.3);
  });
  test('below the average risk: green as in the paper, marked for the light shade', () => {
    expect(rateSlabs(1, 25)).toMatchObject({ cls: 1, below: true });
    expect(rateSlabs(2, 33)).toMatchObject({ cls: 1, below: false });
  });
  test('level 4.3, critical aspects 3.4', () => {
    expect(rateSlabs(3, 35).rr / rateSlabs(2, 35).rr).toBeCloseTo(4.3, 6);
    expect(rateSlabs(2, 35).rr / rateSlabs(2, 35, OTHER_ASPECT).rr).toBeCloseTo(3.4, 6);
  });
  test('AOF is the share of critical aspects in the slope area, not the aspect of the point', () => {
    const rr = sectors => slabs({ bulletin: bulletin(2), ...CRITICAL, area: () => ({ msa: 35, gap: false, sectors }) });
    const third = rr([1, 0, 0, 0, 2, 0, 0, 0]);
    expect(third.aof).toBeCloseTo(1 / 3, 6);
    expect(third.rr / rr([0, 0, 0, 0, 3, 0, 0, 0]).rr).toBeCloseTo(3.4 ** (1 / 3), 6);
  });
  test('level 1 without a core zone: W over N to SE above 2000 m is critical', () => {
    const at = (h, aspect) => rateSlabs(1, 38, { h, aspect }, []);
    for (const aspect of [270, 315, 0, 45, 90, 135]) expect(at(2300, aspect)).toMatchObject({ aof: 1, dce: 300 });
    for (const aspect of [180, 225]) expect(at(2300, aspect).aof).toBe(0);
    expect(at(1800, 0).dce).toBe(-200);
  });
});

const METHODS = {
  grm: (b, place, deg, gap) => grm({ bulletin: b, ...place, steepest: flat(deg, gap) }),
  snowcard: (b, place, deg, gap) => snowcard({ bulletin: b, ...place, steepest: flat(deg, gap) }),
  slabs: (b, place, deg, gap) => slabs({ bulletin: b, ...place, area: area(deg, place.aspect, gap) }),
};
describe.each(Object.entries(METHODS))('%s: rules for all methods', (name, rate) => {
  test('without a danger level there is no rating', () => expect(rate({ dangerRatings: [] }, CRITICAL, 30, false)).toBe(null));
  test('level 5 is not calculated, inside and outside the core zone', () => {
    for (const place of [CRITICAL, OTHER_ASPECT]) {
      const r = rate(bulletin(5), place, 20, false);
      expect(r).toEqual({ stop: true, level: 5 });
    }
  });
  test('missing elevation data in the search area: never green, but a risk that is already visible stays', () => {
    expect(rate(bulletin(2), CRITICAL, 31, false).cls).toBe(1);
    expect(rate(bulletin(2), CRITICAL, 31, true)).toMatchObject({ cls: 0, unknown: true });
    expect(rate(bulletin(2), CRITICAL, NaN, true)).toMatchObject({ cls: 0, unknown: true });
    expect(rate(bulletin(3), CRITICAL, 45, true).cls).toBe(rate(bulletin(3), CRITICAL, 45, false).cls);
  });
});
test('no core zone named: everything is critical in GRM and SnowCard', () => {
  for (const problems of [[], [{ problemType: 'new_snow' }]]) {
    expect(rateGrm(3, 31, { h: 1200, aspect: 180 }, problems).critical).toBe(true);
    expect(rateCard(3, 31, { h: 1200, aspect: 180 }, problems).critical).toBe(true);
  }
});
test('the core zone needs aspect and elevation of the same problem', () => {
  const two = [ZONE, { problemType: 'wet_snow', aspects: ['S'], elevation: { upperBound: '2000' } }];
  expect(rateGrm(2, 30, { h: 3000, aspect: 180 }, two).critical).toBe(false);
  expect(rateGrm(2, 30, { h: 1500, aspect: 180 }, two).critical).toBe(true);
});

test('the danger level can depend on elevation', () => {
  const split = { dangerRatings: [{ mainValue: 'low', elevation: { upperBound: '2000' } },
    { mainValue: 'considerable', elevation: { lowerBound: '2000' } }] };
  expect(levelAt(split, 1999)).toBe(1);
  expect(levelAt(split, 2000)).toBe(3);
});

// Tyrol and Bavaria can name a lower level below (or above) the core zone. That level already is the reduction.
describe('danger level split by elevation: the elevation is counted once only', () => {
  const band = (level, elevation) => ({ mainValue: LEVEL[level], elevation });
  const split = (below, above, problems = [ZONE]) => ({ dangerRatings: [band(below, { upperBound: '2000' }), band(above, { lowerBound: '2000' })], avalancheProblems: problems });
  const all = (b, place, deg) => [grm({ bulletin: b, ...place, steepest: flat(deg) }), snowcard({ bulletin: b, ...place, steepest: flat(deg) }), slabs({ bulletin: b, ...place, area: area(deg, place.aspect) })];

  test('GRM: the level given for this elevation is not lowered again', () => {
    const level = (b, place) => all(b, place, 30)[0].level;
    expect(level(split(3, 4), TOO_LOW)).toBe(3);
    expect(level(split(2, 4), TOO_LOW)).toBe(2);
    expect(level(split(3, 4), OTHER_ASPECT)).toBe(3); // in the band of level 4, other aspect: one lower as before
    expect(level(bulletin(4), TOO_LOW)).toBe(3);      // one level for all elevations: as before
  });
  test('SnowCard: the unfavourable table for the lower level', () => {
    expect(all(split(3, 4), TOO_LOW, 32)[1]).toEqual(rateCard(3, 32));
    expect(all(split(3, 4), OTHER_ASPECT, 32)[1]).toEqual(rateCard(4, 32, OTHER_ASPECT));
  });
  test('SLABS: level of the core zone and distance to it, as with a single level', () => {
    for (const h of [1000, 1742, 1999, 2000, 2500]) for (const aspect of [0, 180]) {
      expect(all(split(3, 4), { h, aspect }, 30)[2].rr, `${h} m`).toBeCloseTo(rateSlabs(4, 30, { h, aspect }).rr, 9);
    }
    expect(all(split(3, 4), TOO_LOW, 30)[2]).toMatchObject({ dl: 4, dce: -100 });
  });
  test('SLABS: higher level below (wet snow in spring)', () => {
    const wet = { problemType: 'wet_snow', aspects: ['S'], elevation: { upperBound: '2000' } };
    expect(all(split(3, 2, [wet]), { h: 2100, aspect: 180 }, 30)[2]).toMatchObject({ dl: 3, dce: -100 });
  });
  test('SLABS: a problem without elevations takes them from the levels; the level given for a place still counts', () => {
    const b = split(3, 4, [{ ...ZONE, elevation: undefined }]);
    expect(all(b, { h: 1950, aspect: 0 }, 30)[2]).toMatchObject({ dl: 4, dce: -50 });
    expect(all(b, { h: 1000, aspect: 0 }, 30)[2]).toMatchObject({ dl: 3, dce: Infinity });
  });
  test('level 5 above: not calculated there, level 4 at the distance below', () => {
    expect(all(split(3, 5), CRITICAL, 30).map(r => r.stop)).toEqual([true, true, true]);
    expect(all(split(3, 5), TOO_LOW, 30)[2]).toMatchObject({ dl: 4, dce: -100 });
  });
});

describe('slope of a terrain tile', () => {
  const KEY = [14, 8667, 5744], MIDDLE = 128 * 256 + 128, MPP = 40075016 * Math.cos(47.24 * Math.PI / 180) / (256 * 2 ** 14);
  const only = tile => (z, x, y) => x === KEY[1] && y === KEY[2] ? tile : undefined;
  const make = fn => new Float32Array(65536).map((_, i) => fn(i & 255, i >> 8));

  test('an even slope: steepest place, 85 % value and aspect agree; a missing neighbour tile is reported, not ignored', () => {
    const heights = only(make(x => x * MPP)); // 45°, faces west
    const steep = steepestTile(heights, ...KEY, 100), sl = slopeAreaTile(heights, ...KEY);
    expect(steep.deg[MIDDLE]).toBeCloseTo(45, 0);
    expect(sl.msa[MIDDLE]).toBeCloseTo(45, 0);
    const sectors = [...sl.sectors.subarray(MIDDLE * 8, MIDDLE * 8 + 8)];
    expect(sectors[6]).toBeGreaterThan(80); // W
    expect(sectors.reduce((a, b) => a + b)).toBe(sectors[6]);
    expect([steep.gap[MIDDLE], sl.gap[MIDDLE]]).toEqual([0, 0]);
    expect([steep.gap[0], sl.gap[0]]).toEqual([1, 1]);
    expect(steep.deg[0]).toBeCloseTo(45, 0); // what is known still counts
  });
  test('cells up to 25° do not count for the aspects', () => {
    const sl = slopeAreaTile(only(make(x => x * MPP * Math.tan(24 * Math.PI / 180))), ...KEY);
    expect([...sl.sectors.subarray(MIDDLE * 8, MIDDLE * 8 + 8)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
  test('the steepest place is found within the radius only', () => {
    // flat, with a 45 m wide band of 45° whose middle is 60 m east of the point
    const from = 128 + 60 / MPP - 3.5, to = from + 7;
    const heights = only(make(x => (Math.min(to, Math.max(from, x)) - from) * MPP));
    const at = r => steepestTile(heights, ...KEY, r).deg[MIDDLE];
    expect(at(20)).toBeCloseTo(0, 3);
    expect(at(70)).toBeCloseTo(45, 0);
  });
  test('a single steep cell counts with the mean of about 20 x 20 m', () => {
    const spike = steepestTile(only(make((x, y) => x === 128 && y === 128 ? 12 : 0)), ...KEY, 20).deg[MIDDLE];
    expect(spike).toBeGreaterThan(5);
    expect(spike).toBeLessThan(30); // about 43° in the cells beside it
  });
});

describe('whole slope up to the next ridge (paused, not used by GRM and SnowCard at the moment)', () => {
  const KEY = [14, 8667, 5744], MPP = 40075016 * Math.cos(47.24 * Math.PI / 180) / (256 * 2 ** 14);
  // heights at [metres east of the point, metres], straight in between
  const profile = (...points) => {
    const height = m => { let i = 1; while (i < points.length - 1 && m > points[i][0]) i++; const [a, ha] = points[i - 1], [b, hb] = points[i]; return ha + (m - a) / (b - a) * (hb - ha); };
    const tiles = [-1, 0, 1].map(d => new Float32Array(65536).map((_, i) => height((d * 256 + (i & 255) - 128) * MPP)));
    return steepestInSlope(wholeSlopeTile((z, x) => tiles[x - KEY[1] + 1], ...KEY), 128, 128);
  };
  test('counts above and below the point, further than the old 70 m, up to 150 m', () => {
    expect(profile([-3000, 0], [90, 1000], [130, 1040], [3000, 1100]).deg).toBeGreaterThan(40); // steep part 90 m above
    expect(profile([-3000, 0], [-130, 100], [-90, 140], [3000, 1140]).deg).toBeGreaterThan(40); // and 90 m below
    expect(profile([-3000, 0], [200, 1000], [240, 1040], [3000, 1100]).deg).toBeLessThan(25); // too far
  });
  test('a ridge ends the slope: the steep far side does not count', () => {
    expect(profile([-3000, -1000], [60, 1020], [3000, -4000]).deg).toBeLessThan(47); // about 34° up to the ridge, 60° behind
  });
  test('flat parts, small humps and the foot of the slope do not end it', () => {
    expect(profile([-3000, 0], [20, 600], [60, 600], [130, 670], [3000, 700]).deg).toBeGreaterThan(40); // terrace
    expect(profile([-3000, 0], [20, 600], [40, 598], [130, 688], [3000, 700]).deg).toBeGreaterThan(40); // hump of 2 m
    expect(profile([-3000, 0], [40, 0], [130, 90], [3000, 100]).deg).toBeGreaterThan(40); // the point is on the flat below
  });
  test('on the ridge itself both sides count', () => {
    expect(profile([-3000, -1000], [0, 1000], [3000, -4000]).deg).toBeGreaterThan(50);
  });
  test('missing elevation data is reported, unless a ridge ends the slope before', () => {
    const only = height => (z, x, y) => x === KEY[1] ? new Float32Array(65536).map((_, i) => height((i & 255) * MPP)) : undefined;
    const slope = wholeSlopeTile(only(m => m * .6), ...KEY);
    expect(steepestInSlope(slope, 245, 128)).toMatchObject({ gap: true });
    expect(steepestInSlope(slope, 128, 128)).toMatchObject({ gap: false });
  });
});

describe('slope area up to the next terrain fold (SLABS, fine tiles)', () => {
  const KEY = [14, 8667, 5744], MPP = 40075016 * Math.cos(47.24 * Math.PI / 180) / (256 * 2 ** 14);
  const tan = deg => Math.tan(deg * Math.PI / 180);
  // terrain that only changes from west to east, as [metres east of the point, slope in degrees from there on]; also in the neighbour tiles
  const area = (...parts) => {
    const height = m => parts.reduce((h, [from, deg], i) => {
      const to = parts[i + 1]?.[0] ?? Infinity;
      return m <= from && i ? h : h + (Math.min(m, to) - (i ? from : 0)) * tan(deg);
    }, 0);
    const tile = x => new Float32Array(65536).map((_, i) => 5000 + height(((x - KEY[1]) * 256 + (i & 255) - 128) * MPP));
    const tiles = [-1, 0, 1].map(d => tile(KEY[1] + d));
    return foldArea(foldTile((z, x) => tiles[x - KEY[1] + 1], ...KEY), 128, 128);
  };
  test('base form: long and narrow on steep slopes, mostly uphill', () => {
    expect(slopeForm(30).up).toBeCloseTo(103.7, 1); // as drawn in Fig. A.10 of the paper, there for 100 instead of 40 m
    expect(slopeForm(30).down).toBeCloseTo(18, 0);
    expect(slopeForm(30).angle).toBeCloseTo(63.75, 2);
    expect(slopeForm(3)).toEqual({ up: 40, down: 40, angle: 180 }); // flat: a circle
  });
  test('an even slope', () => {
    const a = area([-9999, 35]);
    expect(a.msa).toBeCloseTo(35, 0);
    expect(a.gap).toBe(false);
    expect(a.sectors[6]).toBeGreaterThan(0); // W
    expect([...a.sectors].reduce((x, y) => x + y)).toBe(a.sectors[6]);
  });
  test('a steeper part above counts, one below does not', () => {
    expect(area([-9999, 30], [50, 42]).msa).toBeGreaterThan(38);
    expect(area([-9999, 42], [-50, 30]).msa).toBeLessThan(32);
  });
  test('a ridge ends the slope: the steeper far side does not count', () => {
    const a = area([-9999, 32], [45, -50]);
    expect(a.msa).toBeLessThan(35);
    expect(a.sectors[2]).toBeLessThan(a.sectors[6] * .25); // E
  });
  test('missing elevation data only matters inside the area', () => {
    const only = (z, x, y) => x === KEY[1] && y === KEY[2] ? new Float32Array(65536).map((_, i) => (i & 255) * MPP * tan(35)) : undefined;
    const grid = foldTile(only, ...KEY);
    expect(foldArea(grid, 250, 128).gap).toBe(true); // uphill is the edge of the tile
    expect(foldArea(grid, 128, 128).gap).toBe(false);
  });
});

test('js/risk.js does not touch the page', () => {
  const code = readFileSync(new URL('../../js/risk.js', import.meta.url), 'utf8').replace(/\/\/.*/g, '');
  expect(code).not.toMatch(/\b(document|window|localStorage|fetch|import)\b|\$\(/);
});
