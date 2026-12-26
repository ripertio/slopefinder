import { test, expect } from './test-data.js';

// what must never disappear behind a panel: legend, validity of the bulletin, warnings
const uncovered = locator => locator.evaluate(e => {
  const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  const dialog = document.querySelector('dialog[open]');
  if (dialog) { // a modal dialog takes all hits: compare the areas instead
    const d = dialog.getBoundingClientRect();
    return r.right <= d.left || r.left >= d.right || r.bottom <= d.top || r.top >= d.bottom;
  }
  return e.contains(hit);
});

test('Legende, Gültigkeit und Warnhinweis bleiben sichtbar, auch bei offenen Menüs', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#status')).toBeHidden();
  const parts = ['#legend', '#chipDate', '#about'].map(id => page.locator(id));
  const check = async () => { for (const part of parts) { await expect(part).toBeVisible(); expect(await uncovered(part), await part.getAttribute('id')).toBe(true); } };
  await expect(page.locator('#chipDate')).toHaveText(/gültig bis .*15\.0?1\..*17:00/);
  await check();
  await page.getByRole('button', { name: 'Ebenen' }).click();
  await check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await check();
});

test('fehlende Geländedaten sind gekennzeichnet', async ({ page }) => {
  await page.route('**/terrarium/**', route => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.locator('#status')).toContainText('Geländekacheln fehlen');
  await expect(page.locator('#noData')).toBeVisible();
  await page.locator('#c').click({ position: { x: 195, y: 600 } });
  await expect(page.locator('#info')).toContainText('Keine Höhendaten');
});

test('Querformat: Bedienung lässt das Gelände frei und verdeckt nichts Wichtiges', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  await expect(page.locator('#status')).toBeHidden();
  const box = id => page.locator(id).boundingBox();
  const apart = (a, b) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  const check = async () => { for (const id of ['#legend', '#chipDate', '#about']) expect(await uncovered(page.locator(id)), id).toBe(true); };
  expect((await box('#fixed')).height).toBeLessThanOrEqual(60);
  await check();
  await page.getByRole('button', { name: 'Ebenen' }).click();
  const menu = await box('#layers');
  expect(await page.locator('#layers').evaluate(e => e.scrollHeight <= e.clientHeight), 'menu fits without scrolling').toBe(true);
  for (const id of ['#chip', '#fixed', '#layersBtn']) expect(apart(menu, await box(id)), id).toBe(true);
  await check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  expect((await box('#settings')).height).toBeGreaterThan(220);
  await check();
});

test('ohne Ebene keine Legende', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#legend')).toBeVisible();
  await page.getByRole('button', { name: 'Ebenen' }).click();
  await page.locator('#slopes').uncheck();
  await expect(page.locator('#legend')).toBeHidden();
});

test('schmales Handy: Warnung verdeckt die Gültigkeit des Lageberichts nicht', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('**/terrarium/**', route => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.locator('#status')).toContainText('Geländekacheln fehlen');
  await expect(page.locator('#chipDate')).toHaveText(/gültig bis/);
  const chip = await page.locator('#chip').boundingBox(), warning = await page.locator('#status').boundingBox();
  expect(warning.y).toBeGreaterThanOrEqual(chip.y + chip.height);
});
