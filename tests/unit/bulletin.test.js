import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { aspectText, loadBulletin, problemHits, usableBulletin, validNow, watchBulletin } from '../../js/bulletin.js';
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
    const element = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, append() {}, replaceChildren() {} });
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

// the app stays open past the end of the validity (15 Jan, 16:00 UTC)
describe('a bulletin that expires while the app is open', () => {
  const MIN = 60_000, next = { ...b, bulletinID: 'next', avalancheProblems: [], validTime: { startTime: '2026-01-15T16:00:00Z', endTime: '2026-01-16T16:00:00Z' } };
  async function open() {
    vi.useFakeTimers({ now: Date.parse('2026-01-15T15:30:00Z'), toFake: ['Date', 'setInterval', 'clearInterval'] });
    const app = { elements: {}, server: [{ ...b, avalancheProblems: [] }], requests: 0, busy: false, changed: vi.fn(), listeners: {}, hidden: false };
    const element = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, append() {}, replaceChildren() {} });
    vi.stubGlobal('document', { getElementById: id => app.elements[id] ??= element(), createElement: element,
      addEventListener: (type, f) => { app.listeners[type] = f; }, get hidden() { return app.hidden; } });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
    vi.stubGlobal('fetch', async url => {
      if (url.includes('micro-regions')) return { ok: true, json: async () => JSON.parse(fixture('regions.json')) };
      app.requests++;
      if (!app.server) throw new TypeError('offline');
      return { ok: true, json: async () => ({ bulletins: app.server }) };
    });
    await loadBulletin(47.49453, 10.44531);
    watchBulletin({ busy: () => app.busy, changed: app.changed });
    app.requests = 0;
    return app;
  }
  const pass = minutes => vi.advanceTimersByTimeAsync(minutes * MIN);

  test('is not used any more, even before the next check', async () => {
    await open();
    expect(usableBulletin()).not.toBe(null);
    vi.setSystemTime(Date.parse('2026-01-15T16:00:00Z'));
    expect(usableBulletin()).toBe(null);
  });
  test('no requests and no redraw while it is valid', async () => {
    const app = await open();
    await pass(29);
    expect(app.requests).toBe(0);
    expect(app.changed).not.toHaveBeenCalled();
  });
  test('is replaced by the new one within a minute', async () => {
    const app = await open();
    app.server = [next];
    await pass(31);
    expect(usableBulletin()?.b.bulletinID).toBe('next');
    expect(app.changed).toHaveBeenCalled();
  });
  test('no new one: redraw without it, warning, another try every 5 minutes', async () => {
    const app = await open();
    app.server = null;
    await pass(31);
    expect(usableBulletin()).toBe(null);
    expect(app.changed).toHaveBeenCalledTimes(1);
    expect(app.elements.chipTxt.textContent).toMatch(/^Lagebericht abgelaufen/);
    expect(app.elements.chipWarn.textContent).toMatch(/Kein neuer verfügbar/);
    expect(app.requests).toBe(1);
    await pass(3);
    expect(app.requests).toBe(1);
    app.server = [next];
    await pass(3);
    expect(usableBulletin()?.b.bulletinID).toBe('next');
    expect(app.changed).toHaveBeenCalledTimes(2);
  });
  test('the server still has only the old one: the warning stays', async () => {
    const app = await open();
    await pass(31);
    expect(usableBulletin()).toBe(null);
    expect(app.elements.chipTxt.textContent).toMatch(/^Lagebericht abgelaufen/);
    expect(app.elements.chipWarn.textContent).toMatch(/Kein neuer verfügbar/);
  });
  test('back in the foreground: checked at once', async () => {
    const app = await open();
    vi.setSystemTime(Date.parse('2026-01-15T18:00:00Z')); // timers stood still in the background
    app.server = [next];
    app.hidden = true; app.listeners.visibilitychange(); await pass(0);
    expect(app.requests).toBe(0);
    app.hidden = false; app.listeners.visibilitychange(); await pass(0);
    expect(usableBulletin()?.b.bulletinID).toBe('next');
  });
  test('while a panorama is loading: marked as expired, but loaded only afterwards', async () => {
    const app = await open();
    app.server = [next]; app.busy = true;
    await pass(31);
    expect(app.changed).toHaveBeenCalledTimes(1);
    expect(app.requests).toBe(0);
    app.busy = false;
    await pass(1);
    expect(usableBulletin()?.b.bulletinID).toBe('next');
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
