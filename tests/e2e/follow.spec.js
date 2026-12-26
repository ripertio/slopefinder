import { test, expect } from './test-data.js';

test.use({ hasTouch: true, permissions: ['accelerometer', 'gyroscope', 'magnetometer'] }); // Chromium asks for permission too
const direction = page => page.locator('#dirTxt'), button = page => page.getByRole('button', { name: 'Mit dem Handy drehen' });
// the phone held upright towards a magnetic heading; the declination at the default viewpoint is +4°
const point = (page, az, tilt = -10) => page.evaluate(async ([az, tilt]) => {
  for (let i = 0; i < 40; i++) { dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { absolute: true, alpha: (720 - az) % 360, beta: 90 + tilt, gamma: 0 })); await new Promise(done => setTimeout(done, 25)); }
}, [az, tilt]);
const ready = async page => { await page.goto('/'); await expect(page.locator('#mapBtn')).toHaveAttribute('aria-label', / m$/); await expect(page.locator('#status')).toBeHidden(); };
const drag = async (page, dx, dy = 0) => { await page.mouse.move(200, 500); await page.mouse.down(); await page.mouse.move(200 + dx, 500 + dy, { steps: 5 }); await page.mouse.up(); };

test('Panorama folgt dem Handy, geografisch Nord, über 0° hinweg; Korrektur von Hand; ausschalten', async ({ page }) => {
  await ready(page);
  await button(page).click();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  await point(page, 86);
  await expect(direction(page)).toHaveText('O 90°');
  await point(page, 350);
  await expect(direction(page)).toHaveText('N 354°');
  await point(page, 1);
  await expect(direction(page)).toHaveText('N 5°');

  await drag(page, -121); // 10° to the right (12.06 px per degree)
  await expect(direction(page)).toHaveText('N 15°');
  await expect(page.locator('#corr')).toContainText('+10°');
  await point(page, 86); // the correction stays
  await expect(direction(page)).toHaveText('O 100°');
  await page.locator('#corr').click();
  await expect(page.locator('#corr')).toBeHidden();
  await point(page, 86);
  await expect(direction(page)).toHaveText('O 90°');

  await button(page).click();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  await point(page, 200);
  await expect(direction(page)).toHaveText('O 90°');
  await drag(page, 121);
  await expect(direction(page)).toHaveText('O 80°'); // as before, without a correction
  await expect(page.locator('#corr')).toBeHidden();
});

test('Neigung: hoch und runter folgen dem Handy, mit Korrektur von Hand', async ({ page }) => {
  const see = async text => { await page.touchscreen.tap(195, 300); await expect(page.locator('#info')).toContainText(text); };
  await ready(page);
  await button(page).click();
  await point(page, 221, 24);
  await see('Himmel');
  await point(page, 221, -24);
  await see('Exposition');
  await point(page, 221, 80); // almost straight up
  await see('Himmel');
  await point(page, 221, -80); // and down: ground everywhere, also past the point under the feet
  await see('Exposition');
  await page.locator('#info').evaluate(e => { e.hidden = true; });
  await page.touchscreen.tap(195, 600);
  await expect(page.locator('#info')).toContainText('Exposition');
  expect(await page.locator('#c').evaluate(c => [...c.getContext('2d').getImageData(c.width / 2, c.height * .8, 1, 1).data])).toEqual([expect.any(Number), expect.any(Number), expect.any(Number), 255]); // painted
  await point(page, 221, -45); // held as for reading
  await see('Exposition');
  await drag(page, 6, 302); // 25° up; sideways nothing changes
  await expect(direction(page)).toHaveText('SW 225°');
  await expect(page.locator('#corr')).toContainText('↕ +25°');
  await expect(page.locator('#corr')).not.toContainText('↔');
  await point(page, 221, -20);
  await see('Himmel');
  await page.locator('#corr').click();
  await point(page, 221, -24);
  await see('Exposition');
});

test('ohne Sensor: Hinweis, Bedienung wie bisher', async ({ page }) => {
  await ready(page);
  await button(page).click();
  await expect(page.locator('#status')).toContainText('Kein Kompass');
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  await drag(page, -121);
  await expect(direction(page)).toHaveText('SW 235°');
});

for (const answer of ['granted', 'denied']) test(`iPhone: Freigabe beim Antippen (${answer})`, async ({ page }) => {
  await page.addInitScript(answer => {
    window.asked = 0; DeviceOrientationEvent.requestPermission = async () => { window.asked++; window.byTap = navigator.userActivation.isActive; return answer; };
  }, answer);
  await ready(page);
  expect(await page.evaluate(() => window.asked)).toBe(0); // not before the tap
  await button(page).click();
  expect(await page.evaluate(() => [window.asked, window.byTap])).toEqual([1, true]);
  if (answer === 'denied') {
    await expect(page.locator('#status')).toContainText('nicht freigegeben');
    await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
    return;
  }
  await page.evaluate(async () => { for (let i = 0; i < 20; i++) { const e = new DeviceOrientationEvent('deviceorientation', { alpha: 77, beta: 40, gamma: 0 }); e.webkitCompassHeading = 176; e.webkitCompassAccuracy = 10; dispatchEvent(e); await new Promise(done => setTimeout(done, 20)); } });
  await expect(direction(page)).toHaveText('S 180°');
});

test('der Hinweis verdrängt die Warnung zu fehlenden Kacheln nicht auf Dauer', async ({ page }) => {
  await page.route('**/terrarium/**', route => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.locator('#status')).toContainText('Geländekacheln fehlen');
  await button(page).click();
  await expect(page.locator('#status')).toContainText('Kein Kompass');
  await expect(page.locator('#status')).toContainText('Geländekacheln fehlen');
});

test('Querformat: die Taste verdeckt nichts', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await ready(page);
  const a = await button(page).boundingBox(), b = await page.locator('#fixed').boundingBox(), l = await page.locator('#layersBtn').boundingBox();
  expect(Math.min(a.width, a.height)).toBeGreaterThanOrEqual(44);
  expect(a.y + a.height).toBeLessThanOrEqual(b.y);
  expect(a.y + a.height).toBeLessThanOrEqual(l.y);
});
