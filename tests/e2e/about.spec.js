// Info sheet: opens by itself on the first visit only, later from the settings or the line at the bottom
import { test, expect } from './test-data.js';

test.describe('erster Besuch', () => {
  test.use({ aboutSeen: false });
  test('Info-Seite geht von selbst auf, danach nicht mehr', async ({ page }) => {
    await page.goto('/');
    const sheet = page.locator('#aboutSheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.warn')).toContainText('ersetzt weder den Lagebericht noch die eigene Beurteilung im Gelände');
    await expect(sheet.locator('.warn')).toContainText('Nutzung auf eigene Verantwortung');
    await expect(sheet.locator('.warn')).toBeInViewport();
    await page.reload(); // not closed yet: still there
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Verstanden' }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('aboutSeen'))).toBe('true'); // the close event comes a little later
    await page.reload();
    await expect(page.locator('#legend')).toBeVisible();
    await expect(page.locator('#status')).toBeHidden();
    await expect(sheet).toBeHidden();
  });

  test('Lagebericht beim Start legt sich nicht über die Info-Seite', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bullOnStart', 'true'));
    await page.goto('/');
    await expect(page.locator('#chipDate')).toHaveText(/gültig bis/);
    await expect(page.locator('#status')).toBeHidden();
    await expect(page.locator('#aboutSheet')).toBeVisible();
    await expect(page.locator('#bull')).toBeHidden();
  });
});

test('Info-Seite über die Einstellungen: Quellen, Lizenzen, Stand', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#legend')).toBeVisible();
  await expect(page.locator('#aboutSheet')).toBeHidden();
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Über Slopefinder' }).click();
  await expect(page.locator('#settings')).toBeHidden();
  const sheet = page.locator('#aboutSheet');
  await expect(sheet).toBeVisible();
  for (const text of ['experimentell', 'Sonny', 'CC BY 4.0', 'Lawinenwarndienste', 'Tirol', 'OpenStreetMap', 'ODbL', 'OpenTopoMap']) await expect(sheet).toContainText(text);
  expect((await sheet.innerText()).trim().split(/\s+/).length, 'words').toBeLessThanOrEqual(200);
  const keys = sheet.locator('.keys img');
  await expect(keys).toHaveCount(5); // the buttons on the right
  expect(await keys.evaluateAll(all => all.every(i => i.complete && i.naturalWidth))).toBe(true);
  await expect(page.locator('#tilesDate')).toContainText('2. Januar 2026'); // from the manifest, not written by hand
});
