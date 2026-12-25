import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { aspectText, loadBulletin, problemHits, usableBulletin, validNow } from '../../js/bulletin.js';
import { bound } from '../../js/risk.js';

const fixture = name => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const { bulletins } = JSON.parse(fixture('bulletin.json')), [b] = bulletins;
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

test.each([
  ['2026-01-14T15:59:59Z', false],
  ['2026-01-14T16:00:00Z', true],
  ['2026-01-15T15:59:59Z', true],
  ['2026-01-15T16:00:00Z', false],
])('valid at %s: %s', (now, valid) => {
  expect(validNow(b, Date.parse(now))).toBe(valid);
});

// offline: the region outline is there, the bulletin only as stored earlier
describe('a stored bulletin', () => {
  test.each([
    ['is used while it is valid', '2026-01-15T09:00:00Z', true],
    ['is not used after it has expired', '2026-01-15T17:00:00Z', false],
  ])('%s', async (_, now, used) => {
    vi.useFakeTimers({ now: Date.parse(now), toFake: ['Date'] });
    const elements = {};
    const element = () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {}, replaceChildren() {} });
    vi.stubGlobal('document', { getElementById: id => elements[id] ??= element(), createElement: element });
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ fetchedAt: 0,
      bulletins: [{ ...b, avalancheProblems: [] }] }) }); // no problems: no symbols to draw
    vi.stubGlobal('fetch', async url => {
      if (url.includes('micro-regions')) return new Response(fixture('regions.json'));
      throw new TypeError('offline');
    });
    await loadBulletin(47.49453, 10.44531);
    expect(!!usableBulletin()).toBe(used);
    if (!used) expect(elements.chipTxt.textContent).toMatch(/^Lagebericht abgelaufen/);
  });
});

test('a problem applies only to its aspects and elevations', () => {
  const [problem] = b.avalancheProblems;
  expect(problemHits(problem, 1600, 'N')).toBe(true);
  expect(problemHits(problem, 1599, 'N')).toBe(false);
  expect(problemHits(problem, 1600, 'S')).toBe(false);
});

test('treeline counts as 1600 m as lower and 1900 m as upper bound', () => {
  expect(bound('treeline', 'lower')).toBe(1600);
  expect(bound('treeline', 'upper')).toBe(1900);
});

test('aspects are written as a range, also across north', () => {
  expect(aspectText(['NW', 'N', 'NE', 'E'], ' bis ')).toBe('NW bis O');
  expect(aspectText(['N', 'S'], ' bis ')).toBe('N, S');
});
