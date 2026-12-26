import { test, expect } from './test-data.js';

const panorama = page => page.locator('#c').evaluate(c => c.toDataURL());
const terrainShown = page => expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', / m$/); // elevation: known once the terrain is drawn
const slopes = page => page.locator('#legend').getByText('30–35°'), risk = page => page.locator('#legend .lg-grm');
const useRisk = page => page.addInitScript(() => localStorage.setItem('layer', '"grm"'));

test('Gelände wird geladen, während der Lagebericht noch aussteht; danach folgen die Farben', async ({ page }) => {
  await useRisk(page);
  let answer; const wait = new Promise(done => { answer = done; });
  await page.route('**/2026-01-15-DE-BY.de.json', async route => { await wait; await route.fallback(); });
  await page.goto('/');
  await terrainShown(page);
  await expect(page.locator('#chipTxt')).toHaveText('Lagebericht wird geladen…');
  await expect(page.locator('#chipDate')).toHaveText('bis dahin gelten alle Steilhänge als kritisch');
  await expect(slopes(page)).toBeVisible(); // without a bulletin: all steep slopes
  await expect(risk(page)).toBeHidden();
  await expect(page.locator('#status')).toBeHidden();
  const before = await panorama(page);
  answer();
  await expect(page.locator('#chipLvl')).toHaveText('2');
  await expect(risk(page)).toBeVisible();
  expect(await panorama(page)).not.toBe(before);
});

test('Regionsgrenzen hängen: Panorama und Standpunktwechsel gehen trotzdem', async ({ page }) => {
  await page.route('**/micro-regions/**', () => {}); // never answered
  await page.goto('/');
  await terrainShown(page);
  await expect(page.locator('#status')).toBeHidden();
  const start = await page.locator('#mapBtn').getAttribute('aria-label');
  await page.locator('#c').click({ position: { x: 195, y: 480 } });
  await page.locator('#info').click();
  await expect(page.locator('#mapBtn')).not.toHaveAttribute('aria-label', start);
  await terrainShown(page);
});

test('Lagebericht schneller als das Gelände: gleich mit den richtigen Farben', async ({ page }) => {
  await useRisk(page);
  let answer; const wait = new Promise(done => { answer = done; });
  await page.route('**/terrarium/**', async route => { await wait; await route.fallback(); });
  await page.goto('/');
  await expect(page.locator('#chipLvl')).toHaveText('2');
  await expect(page.locator('#status')).toContainText('Gelände wird geladen');
  answer();
  await terrainShown(page);
  await expect(risk(page)).toBeVisible();
});
