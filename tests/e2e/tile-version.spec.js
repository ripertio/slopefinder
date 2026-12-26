// Rebuilt terrain tiles must reach devices that hold older ones. With the real service worker and a server of its own:
// version 1 of the tiles is flat at 1000 m, version 2 at 2000 m, so the elevation in the position pill tells which one is used.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { terrariumPng } from '../support/terrain.js';

test.use({ serviceWorkers: 'allow', launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] } }); // nothing from outside

const PNG = { 1: terrariumPng(() => 1000), 2: terrariumPng(() => 2000) };
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', json: 'application/json' };
const ownTiles = {}; // all tiles within reach of the default viewpoint and its field
for (const z of [11, 12, 13, 14]) {
  const f = 2 ** (z - 11), [x, y] = [1083, 716]; // z11 tile with the viewpoint
  for (let i = -3 * f; i < 4 * f; i++) for (let j = -3 * f; j < 4 * f; j++) ownTiles[`${z}/${x * f + i}/${y * f + j}`] = { res_m: 10 };
}

let server, url, state;
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aboutSeen', 'true')); // no info sheet over the page
  state = { version: 1, down: false, tile: () => true }; // tile(n): does the n-th tile request get an answer?
  let asked = 0;
  server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (state.down) return req.socket.destroy();
    if (path === '/tiles/manifest.json') return res.end(JSON.stringify({ generated: `2026-01-0${state.version}T00:00:00+00:00`, zooms: [11, 12, 13, 14], tiles: ownTiles }));
    if (path.startsWith('/tiles/') && path.endsWith('.png')) {
      if (!state.tile(asked++)) return res.writeHead(503).end();
      return res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' }).end(PNG[state.version]); // as nginx
    }
    try {
      const body = await readFile(new URL('../..' + (path === '/' ? '/index.html' : path), import.meta.url));
      res.writeHead(200, { 'content-type': TYPES[path.split('.').pop()] ?? 'text/html' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${server.address().port}/`;
});
test.afterEach(() => { server.closeAllConnections(); server.close(); });

const elevation = (page, text) => expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', new RegExp(`· ${text.replace('.', '\\.')} m$`));
async function firstVisit(page) {
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now through the service worker, which keeps the tiles
  await elevation(page, '1.000');
}
const savedVersions = page => page.evaluate(async () => {
  const keys = await (await caches.open('tiles-saved')).keys();
  return [...new Set(keys.filter(k => k.url.includes('/tiles/')).map(k => new URL(k.url).searchParams.get('v')?.slice(0, 10) ?? 'none'))].sort();
});

test('neu gebaute Kacheln ersetzen die schon angesehenen', async ({ page }) => {
  await firstVisit(page);
  state.version = 2;
  await page.reload();
  await elevation(page, '2.000');
});

test('Offline-Feld bleibt nutzbar, bis alle neuen Kacheln geladen sind', async ({ page }) => {
  await firstVisit(page);
  await expect(page.locator('#status')).toBeHidden();
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Offline-Felder auf der Karte wählen' }).click();
  const { width, height } = await page.locator('#mapView').boundingBox();
  await page.locator('#mapView').click({ position: { x: width / 2, y: height / 2 } });
  await page.locator('#offGo').click();
  await expect(page.locator('#status')).toContainText(/^Gespeichert|gespeichert:/);
  expect(await savedVersions(page)).toEqual(['2026-01-01']);
  await page.evaluate(() => caches.delete('tiles-runtime')); // only the saved field counts

  // new tiles, but none of them can be loaded: the old ones stay in use
  Object.assign(state, { version: 2, tile: () => false });
  await page.reload();
  await elevation(page, '1.000');
  // the update breaks off half way
  state.tile = n => n % 2;
  await page.reload();
  await expect.poll(() => savedVersions(page)).toEqual(['2026-01-01', '2026-01-02']);
  await page.waitForTimeout(1500);
  state.down = true;
  await page.reload();
  await expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', /· [12]\.000 m$/);
  await expect(page.locator('#status')).toBeHidden(); // no tile is missing
  expect(await savedVersions(page)).toEqual(['2026-01-01', '2026-01-02']);

  // the next start completes it; only then the old ones go
  Object.assign(state, { down: false, tile: () => true });
  await page.reload();
  await expect.poll(() => savedVersions(page)).toEqual(['2026-01-02']);
  await page.evaluate(() => caches.delete('tiles-runtime'));
  state.down = true;
  await page.reload();
  await elevation(page, '2.000');
  await expect(page.locator('#status')).toBeHidden();
});

test('Info-Seite geht auch offline auf', async ({ page }) => {
  await firstVisit(page);
  state.down = true;
  await page.reload();
  await page.locator('#about').click();
  await expect(page.locator('#aboutSheet')).toBeVisible();
  await expect(page.locator('#tilesDate')).toContainText('1. Januar 2026');
});
