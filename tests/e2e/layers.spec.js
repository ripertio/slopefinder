import { test, expect } from './test-data.js';

const panorama = page => page.locator('#c').evaluate(c => c.toDataURL());

test('App lädt, Layer wechseln, Legende ändert sich', async ({ page }) => {
  await page.goto('/');
  // the bulletin is in, and the status line disappears once terrain and peak names are drawn
  await expect(page.locator('#chipLvl')).toHaveText('2');
  await expect(page.locator('#status')).toBeHidden();

  const legend = page.locator('#legend');
  const slopeClass = legend.getByText('30–35°'), riskScale = legend.getByText('grenzwertig');
  await expect(slopeClass).toBeVisible();
  await expect(riskScale).toBeHidden();
  const slopes = await panorama(page);

  await page.getByRole('button', { name: 'Ebenen' }).click();
  await page.getByRole('checkbox', { name: /Erfahrene/ }).check();
  await expect(page.getByRole('checkbox', { name: 'Hangneigung' })).not.toBeChecked();
  await expect(riskScale).toBeVisible();
  await expect(slopeClass).toBeHidden();
  expect(await panorama(page), 'panorama is recoloured').not.toBe(slopes);

  await page.getByRole('checkbox', { name: /Erfahrene/ }).uncheck();
  await expect(legend).toBeHidden(); // no colours, no legend

  await page.getByRole('checkbox', { name: 'Hangneigung' }).check();
  await expect(slopeClass).toBeVisible();
  await expect(riskScale).toBeHidden();
});
