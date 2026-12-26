// Playwright `test` with fixed data: clock, bulletin, regions, peaks and terrain. Any other request
// off the test server is blocked and fails the test, so no test can come to depend on live data.
import { readFileSync } from 'node:fs';
import { test as base, expect } from '@playwright/test';
import { mountainTile } from '../support/terrain.js';

const fixture = name => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const NOW = '2026-01-15T09:00:00Z'; // inside validTime of fixtures/bulletin.json
const mapTile = readFileSync(new URL('../../icon-192.png', import.meta.url)); // any picture will do
const ownTile = '12/2166/1432'; // the field around the default viewpoint
const JSON_FILES = {
  // own tiles/ are not in git: the same single tile everywhere, also where the real ones exist
  '/tiles/manifest.json': JSON.stringify({ generated: '2026-01-02T03:00:00+00:00', tiles: { [ownTile]: { res_m: 10 } }, zooms: [12] }),
  '/tiles/peaks.json': fixture('peaks.json'),
  '/micro-regions/DE-BY_micro-regions.geojson.json': fixture('regions.json'),
  '/eaws_bulletins/2026-01-15/2026-01-15-DE-BY.de.json': fixture('bulletin.json'),
};

export const test = base.extend({
  aboutSeen: [true, { option: true }], // false: first visit, the info sheet opens by itself
  fixedData: [async ({ page, baseURL, aboutSeen }, use) => {
    if (aboutSeen) await page.addInitScript(() => localStorage.setItem('aboutSeen', 'true'));
    const unexpected = [], errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime(NOW);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const headers = { 'access-control-allow-origin': '*' };
      const json = JSON_FILES[url.pathname];
      if (json) return route.fulfill({ body: json, contentType: 'application/json', headers });
      const tile = url.pathname.match(/\/(?:terrarium|tiles)\/(\d+)\/(\d+)\/(\d+)\.png$/);
      if (tile) return route.fulfill({ body: mountainTile(...tile.slice(1).map(Number)), contentType: 'image/png', headers });
      if (url.hostname.endsWith('.tile.opentopomap.org')) return route.fulfill({ body: mapTile, contentType: 'image/png', headers });
      // the app first asks for the next day's bulletin, which is not published yet
      if (url.hostname === 'static.avalanche.report') return route.fulfill({ status: 404, headers });
      if (url.origin === baseURL && !url.pathname.startsWith('/tiles/')) return route.continue();
      unexpected.push(url.href);
      return route.abort();
    });
    await use();
    expect(unexpected, 'requests without test data').toEqual([]);
    expect(errors, 'uncaught errors in the page').toEqual([]);
  }, { auto: true }],
});
export { expect };
