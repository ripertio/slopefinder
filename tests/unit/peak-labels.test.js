import { expect, test } from 'vitest';
import { labelText } from '../../js/panorama.js';

// a pill starts at (x, y) and rises to the right at 45°; lengths of name with elevation / name only
const card = { left: 50, top: 16, right: 310, bottom: 88 };

test('a peak label that fits keeps name and elevation', () => {
  expect(labelText(400, 180, 140, 90, [card])).toBe('full');
  expect(labelText(100, 180, 140, 90, [])).toBe('full');
});
test('where only the elevation would go under a card, the name stays', () => {
  expect(labelText(100, 180, 140, 90, [card])).toBe('name');
});
test('where even the name would be covered, the label is left out', () => {
  expect(labelText(100, 130, 140, 90, [card])).toBe('none');
  expect(labelText(100, 180, 140, 90, [{ left: 0, top: 150, right: 844, bottom: 200 }])).toBe('none');
});
