import { test, expect } from './test-data.js';

const ME = { latitude: 47.5, longitude: 10.46 };
test.use({ permissions: ['geolocation'], geolocation: ME });

test('Kompass-Taste: zum eigenen Standort, blau nur solange der Standpunkt dort ist', async ({ page, context }) => {
  await page.goto('/');
  const button = page.locator('#compass'), ready = () => expect(page.locator('#status')).toBeHidden();
  await ready();
  await expect(button).not.toHaveClass(/here/);

  await button.click();
  await expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', /47,5000° N, 10,4600° O/);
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

test.describe('Handy', () => {
  test.use({ hasTouch: true });
  for (const [width, height] of [[390, 844], [320, 640], [667, 375]]) test(`Tasten rechts untereinander: Einstellungen, Mitdrehen, Karte, Kompass, Ebenen (${width} x ${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('#status')).toBeHidden();
    const boxes = await Promise.all(['#settingsBtn', '#follow', '#mapBtn', '#compass', '#layersBtn'].map(id => page.locator(id).boundingBox()));
    boxes.forEach(({ x, width: w, height: h }) => {
      expect(Math.min(w, h)).toBeGreaterThanOrEqual(44);
      expect(x + w / 2).toBeCloseTo(boxes[0].x + boxes[0].width / 2, 0);
      expect(x + w / 2).toBeGreaterThan(width - 80);
    });
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].y - boxes[i - 1].y - boxes[i - 1].height).toBeCloseTo(8, 0);
    const fixed = await page.locator('#legend').boundingBox(), last = boxes.at(-1);
    expect(last.y + last.height <= fixed.y || last.x >= fixed.x + fixed.width).toBe(true);
    await expect(page.locator('#fixed')).not.toContainText('° N'); // no position at the bottom
  });
});
