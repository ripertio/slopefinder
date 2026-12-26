// The long info page: it is there, with imprint and privacy notice
import { test, expect } from './test-data.js';

test('Info-Blatt führt zur Info-Seite mit Impressum und Datenschutz', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Info', exact: true }).click();
  await page.locator('#aboutSheet').getByRole('link', { name: 'Mehr zu Slopefinder' }).click();
  await expect(page).toHaveURL(/info\.html$/);
  for (const name of ['Impressum', 'Datenschutz']) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Inception' }).click();
  await expect(page).toHaveURL(/inception\.html$/);
  await expect(page.getByRole('heading', { name: 'Slopefinder', exact: true })).toBeVisible();
});
