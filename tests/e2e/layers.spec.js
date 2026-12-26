import { readFileSync } from 'node:fs';
import { test, expect } from './test-data.js';

const panorama = page => page.locator('#c').evaluate(c => c.toDataURL());

test('App lädt, Layer wechseln, Legende ändert sich', async ({ page }) => {
  await page.goto('/');
  // the bulletin is in, and the status line disappears once terrain and peak names are drawn
  await expect(page.locator('#chipLvl')).toHaveText('2');
  await expect(page.locator('#status')).toBeHidden();

  const legend = page.locator('#legend');
  const slopeClass = legend.getByText('30–35°');
  const RISK = { GRM: 'erhöht', SnowCard: 'unter 27° nicht bewertet', SLABS: '× Durchschnittsrisiko' }; // a part of each legend
  await expect(slopeClass).toBeVisible();
  for (const text of Object.values(RISK)) await expect(legend.getByText(text)).toBeHidden();
  const slopes = await panorama(page);

  await page.getByRole('button', { name: 'Ebenen' }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(5); // slopes, three risk layers, contour lines
  const seen = [slopes];
  for (const [name, text] of Object.entries(RISK)) {
    await page.getByRole('checkbox', { name }).check();
    for (const other of ['Hangneigung', ...Object.keys(RISK)]) await expect(page.getByRole('checkbox', { name: other })).toBeChecked({ checked: other === name });
    for (const [other, t] of Object.entries(RISK)) await expect(legend.getByText(t)).toBeVisible({ visible: other === name });
    await expect(slopeClass).toBeHidden();
    await expect(legend.getByText('Stufe 5')).toBeHidden();
    const image = await panorama(page);
    expect(seen, `${name}: panorama is recoloured`).not.toContain(image);
    seen.push(image);
  }
  await page.getByRole('checkbox', { name: 'SLABS' }).uncheck();
  await expect(legend).toBeHidden(); // no colours, no legend

  await page.getByRole('checkbox', { name: 'Hangneigung' }).check();
  await expect(slopeClass).toBeVisible();
  await expect(legend.getByText(RISK.SLABS)).toBeHidden();
});

test('Stufe 5: Hinweis statt Bewertung', async ({ page }) => {
  await page.route('**/eaws_bulletins/**', async route => {
    if (!route.request().url().includes('DE-BY')) return route.fallback();
    const file = JSON.parse(readFileSync(new URL('../fixtures/bulletin.json', import.meta.url), 'utf8'));
    file.bulletins[0].dangerRatings[0].mainValue = 'very_high';
    await route.fulfill({ json: file });
  });
  await page.addInitScript(() => localStorage.setItem('layer', '"grm"'));
  await page.goto('/');
  await expect(page.locator('#chipLvl')).toHaveText('5');
  await expect(page.locator('#status')).toBeHidden();
  await expect(page.locator('#legend').getByText('Stufe 5: Verzicht')).toBeVisible();
  await page.locator('#c').click({ position: { x: 195, y: 480 } });
  await expect(page.locator('#info')).toContainText('Stufe 5: Verzicht');
});

for (const old of ['expert', 'beginner']) test(`gespeicherte frühere Ebene '${old}' wird zu Hangneigung`, async ({ page }) => {
  await page.addInitScript(l => localStorage.setItem('layer', JSON.stringify(l)), old);
  await page.goto('/');
  await expect(page.locator('#slopes')).toBeChecked();
  await expect(page.locator('#legend').getByText('30–35°')).toBeVisible();
});
