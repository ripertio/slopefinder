import { test, expect } from './test-data.js';

const position = page => page.evaluate(() => ['lat', 'lon'].map(id => +document.getElementById(id).value));
const loaded = page => expect(page.locator('#status')).toBeHidden();

test('Standpunkt über Panorama und Karte wechseln', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#chipLvl')).toHaveText('2');
  await loaded(page);
  const start = await position(page);

  // tap on the terrain below the horizon: what is there, then go there
  await page.locator('#c').click({ position: { x: 195, y: 480 } });
  const info = page.locator('#info');
  await expect(info).toContainText(/\d m · \d+° · Exposition/);
  await info.click();
  await expect(info).toBeHidden();
  await loaded(page);
  const second = await position(page);
  expect(second).not.toEqual(start);

  await page.getByRole('button', { name: 'Karte: Standpunkt wählen' }).click();
  const map = page.locator('#mapView');
  await map.click({ position: { x: 120, y: 300 } });
  await expect(page.locator('#mapWhere')).toContainText('Neuer Standpunkt');
  await page.locator('#mapGo').click();
  await expect(map).toBeHidden();
  await loaded(page);
  expect(await position(page)).not.toEqual(second);
  await expect(page.locator('#dirTxt')).toHaveText('SW 225°'); // the direction stays
});
