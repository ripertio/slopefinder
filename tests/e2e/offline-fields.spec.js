import { test, expect } from './test-data.js';

test('Offline-Felder: nur Felder mit eigenen Geländedaten sind wählbar', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#chipLvl')).toHaveText('2');
  await expect(page.locator('#status')).toBeHidden();

  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Offline-Felder auf der Karte wählen' }).click();
  const card = page.locator('#offCard'), map = page.locator('#mapView');
  await expect(card).toContainText('Noch nichts offline gespeichert');

  const { width, height } = await map.boundingBox();
  await map.click({ position: { x: width / 2, y: height / 2 } }); // the viewpoint, inside the field with own data
  await expect(card).toContainText('1 Feld gewählt');
  await expect(page.locator('#offGo')).toBeVisible();

  await map.click({ position: { x: 40, y: height / 2 } }); // far to the west: no own data
  await expect(page.locator('#status')).toContainText('Offline nur im Gebiet der eigenen Geländedaten');
  await expect(card).toContainText('1 Feld gewählt');
});
