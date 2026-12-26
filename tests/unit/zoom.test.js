import { expect, test } from 'vitest';
import { ZOOM, zoomed } from '../../js/panorama.js';

const view = { az: 350, el: -5, zoom: 1 };
test('zooming in the middle keeps the direction', () => {
  expect(zoomed(view, 2, 0, 0, 10)).toEqual({ az: 350, el: -5, zoom: 2 });
});
test('the spot under the fingers stays there, also across north', () => {
  const [dx, dy, ppd] = [150, 100, 10], spot = v => [(v.az + dx / (ppd * v.zoom)) % 360, v.el - dy / (ppd * v.zoom)];
  const after = zoomed(view, 2, dx, dy, ppd); // before: 15° right of 350° = 5°
  expect(spot(view)).toEqual([5, -15]);
  spot(after).forEach((v, i) => expect(v).toBeCloseTo(spot(view)[i], 9));
});
test('zoom has limits', () => {
  expect(zoomed(view, 100, 0, 0, 10).zoom).toBe(ZOOM.max);
  expect(zoomed(view, .01, 0, 0, 10).zoom).toBe(ZOOM.min);
});
