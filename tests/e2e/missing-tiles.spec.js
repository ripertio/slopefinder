import { test, expect } from './test-data.js';

const panorama = page => page.locator('#c').evaluate(c => c.toDataURL());
const warning = page => expect(page.locator('#status')).toContainText('Geländekacheln fehlen');
const risk = l => page => page.addInitScript(layer => localStorage.setItem('layer', JSON.stringify(layer)), l);
// every second column of terrain tiles is missing, so all others lack neighbours
async function loseTiles(page) {
  const state = { lost: true };
  await page.route('**/terrarium/**', route => state.lost && route.request().url().match(/\/(\d+)\/\d+\.png/)[1] % 2 ? route.fulfill({ status: 503 }) : route.fallback());
  return state;
}
const events = { 'wieder online': () => window.dispatchEvent(new Event('online')), 'wieder im Vordergrund': () => document.dispatchEvent(new Event('visibilitychange')) };

for (const [name, event] of Object.entries(events)) test(`fehlende Kacheln: ${name} werden sie geladen und alles neu berechnet`, async ({ page }) => {
  await risk('slabs')(page);
  await page.goto('/');
  await expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', / m$/);
  await expect(page.locator('#status')).toBeHidden();
  const complete = await panorama(page);

  const state = await loseTiles(page);
  await page.reload();
  await warning(page);
  await expect(page.locator('#noData')).toBeVisible();
  expect(await panorama(page)).not.toBe(complete);
  await page.evaluate(event); // still missing: nothing changes
  await warning(page);

  state.lost = false;
  await page.evaluate(event);
  await expect(page.locator('#status')).toBeHidden();
  await expect(page.locator('#noData')).toBeHidden();
  expect(await panorama(page)).toBe(complete); // the same as if nothing had been missing
});

test('fehlende Kacheln nach einem Standortwechsel: ebenso, die Blickrichtung bleibt', async ({ page }) => {
  await risk('grm')(page);
  await page.goto('/');
  await expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', / m$/);
  await expect(page.locator('#status')).toBeHidden();
  const state = await loseTiles(page);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.locator('#lat').fill('47.8');
  await page.locator('#lon').fill('10.9');
  await page.keyboard.press('Escape');
  await expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', /47,8000° N, 10,9000° O/);
  await warning(page);
  await page.locator('#c').focus().catch(() => {});
  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(120, 400); await page.mouse.up(); // look elsewhere
  const direction = await page.locator('#dirTxt').textContent();
  expect(direction).not.toBe('SW 225°');
  const before = await panorama(page);
  state.lost = false;
  await page.evaluate(events['wieder online']);
  await expect(page.locator('#status')).toBeHidden();
  await expect(page.locator('#noData')).toBeHidden();
  expect(await panorama(page)).not.toBe(before);
  await expect(page.locator('#dirTxt')).toHaveText(direction);
});
