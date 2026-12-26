import { test, expect } from './test-data.js';

test('Computer: keine Taste zum Mitdrehen; Zoom mit + und −, Strg+Rad', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', / m$/);
  await expect(page.locator('#follow')).toBeHidden();
  const image = () => page.locator('#c').evaluate(c => c.toDataURL()), start = await image();
  await page.keyboard.press('+');
  const closer = await image();
  expect(closer).not.toBe(start);
  await expect(page.locator('#dirTxt')).toHaveText('SW 225°');
  await page.keyboard.press('0');
  await page.mouse.move(195, 422);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -200); await page.keyboard.up('Control');
  expect(await image()).not.toBe(start);
});

test.describe('Handy', () => {
  test.use({ hasTouch: true });
  test('zwei Finger zoomen, kein Antippen dabei; danach trifft ein Tipp die richtige Stelle', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', / m$/);
    await expect(page.locator('#status')).toBeHidden();
    const tap = async () => { await page.touchscreen.tap(195, 520); await expect(page.locator('#info')).toContainText('Exposition'); return page.locator('#info').textContent(); };
    const before = await tap();
    const cdp = await page.context().newCDPSession(page), touch = (type, ...ys) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: ys.map((y, id) => ({ x: 195, y, id })) });
    await touch('touchStart', 480, 560); // middle at the tapped spot
    for (let i = 1; i <= 5; i++) await touch('touchMove', 480 - 10 * i, 560 + 10 * i);
    await touch('touchEnd');
    await expect(page.locator('#info')).toBeHidden();
    await expect(page.locator('#dirTxt')).toHaveText('SW 225°');
    expect(await tap()).toBe(before); // zoomed in around this spot
  });
});
