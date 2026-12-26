import { describe, expect, test } from 'vitest';
import { colour } from '../../js/panorama.js';
import { LAYERS, cardRGB } from '../../js/theme.js';

const LIT = 315, SHADED = 135; // aspects towards and away from the light
const paint = (t, d, rt, rateOn) => colour(t, 2000, d, rt, rateOn, { mode: 'slope' }, null);

// [name, legend colour, painted colour for an aspect and distance]
const cases = [
  ...[32, 38, 43, 50].map((slope, i) => [`slope ${slope}°`, LAYERS.slopes[i], (aspect, d) => paint({ slope, aspect }, d, null, false)[0]]),
  ...['grm', 'slabs'].flatMap(method => [1, 2, 3].map(cls => [`${method} step ${cls}`, LAYERS.risk[cls - 1], (aspect, d) => paint({ slope: 38, aspect }, d, { method, cls }, true)[2]])),
  ['SLABS below average', LAYERS.below, (aspect, d) => paint({ slope: 38, aspect }, d, { method: 'slabs', cls: 1, below: true }, true)[2]],
  ['level 5', LAYERS.stop, (aspect, d) => paint({ slope: 38, aspect }, d, { stop: true, level: 5 }, true)[2]],
  ...[0, .5, 1, 1.7, 2, 3].map(value => [`SnowCard ${value}`, cardRGB(value), (aspect, d) => paint({ slope: 38, aspect }, d, { method: 'snowcard', cls: 1 + Math.floor(value), value }, true)[2]]),
];
describe.each(cases)('layer colour: %s', (_, legend, painted) => {
  test('is the legend colour on the lit side, at any distance', () => {
    for (const d of [100, 24000]) painted(LIT, d).forEach((v, i) => expect(v).toBeCloseTo(legend[i], 0));
  });
  test('shows the relief: the shaded side is a darker shade of the same hue', () => {
    const shaded = painted(SHADED, 100), factor = shaded[0] / legend[0];
    expect(factor).toBeLessThan(.85);
    expect(factor).toBeGreaterThan(.6);
    shaded.forEach((v, i) => expect(v / legend[i]).toBeCloseTo(factor, 5));
  });
});

test('without a layer the terrain is neutral grey with a clear difference between lit and shaded side', () => {
  const grey = (slope, aspect, d) => {
    const [r, g, b] = paint({ slope, aspect }, d, null, false)[1];
    expect(r).toBe(g);
    expect(g).toBe(b);
    return r;
  };
  for (const slope of [0, 20, 38, 70]) for (const aspect of [0, SHADED, LIT]) for (const d of [50, 24000])
    expect(grey(slope, aspect, d)).toBeGreaterThan(150);
  expect(grey(38, LIT, 1000) - grey(38, SHADED, 1000)).toBeGreaterThan(50);
});

test('SnowCard colours run smoothly from green over yellow and orange to red', () => {
  expect([0, 1, 2, 3].map(cardRGB)).toEqual(LAYERS.snowcard);
  expect(cardRGB(1.5)).toEqual(LAYERS.snowcard[1].map((v, i) => (v + LAYERS.snowcard[2][i]) / 2));
});
