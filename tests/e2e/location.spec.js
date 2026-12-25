import { test, expect } from './test-data.js';

const ME = { latitude: 47.5, longitude: 10.46 };
test.use({ permissions: ['geolocation'], geolocation: ME });

test('Kompass-Taste: zum eigenen Standort, blau nur solange der Standpunkt dort ist', async ({ page, context }) => {
  await page.goto('/');
  const button = page.locator('#compass'), ready = () => expect(page.locator('#status')).toBeHidden();
  await ready();
  await expect(button).not.toHaveClass(/here/);

  await button.click();
  await expect(page.locator('#posTxt')).toContainText('47,5000° N, 10,4600° O');
  await ready();
  await expect(button).toHaveClass(/here/);
  await expect(page.locator('#dirTxt')).toHaveText('SW 225°'); // same view direction

  // walked on: noticed when coming back to the app
  await context.setGeolocation({ latitude: 47.51, longitude: 10.46 });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(button).not.toHaveClass(/here/);
  await button.click();
  await expect(button).toHaveClass(/here/);
  await ready();

  // moved the viewpoint on the map
  await page.locator('#mapBtn').click();
  await page.locator('#mapView').click({ position: { x: 120, y: 300 } });
  await page.locator('#mapGo').click();
  await expect(button).not.toHaveClass(/here/);
});

test('Tasten oben rechts untereinander: Einstellungen, Kompass, Ebenen', async ({ page }) => {
  await page.goto('/');
  const boxes = await Promise.all(['#settingsBtn', '#compass', '#layersBtn'].map(id => page.locator(id).boundingBox()));
  boxes.forEach(({ x, width, height }) => {
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    expect(x + width / 2).toBeCloseTo(boxes[0].x + boxes[0].width / 2, 0);
    expect(x + width / 2).toBeGreaterThan(390 - 80);
  });
  for (const i of [1, 2]) expect(boxes[i].y - boxes[i - 1].y - boxes[i - 1].height).toBeCloseTo(8, 0);
});
