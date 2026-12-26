// GPX track from a file on the device: on the map, in the panorama, kept for the next start
import { test, expect } from './test-data.js';

// from the viewpoint to the next peak in the south-west (1.5 km west and south, see support/terrain.js)
const step = 1500 / 20, points = Array.from({ length: 21 }, (_, i) => [47.49453 - i * step / 111320, 10.44531 - i * step / 75214]);
const file = body => ({ name: 'Meine Tour.gpx', mimeType: 'application/octet-stream', buffer: Buffer.from(body) });
const gpx = `<gpx><trk><trkseg>${points.map(([la, lo]) => `<trkpt lat="${la}" lon="${lo}"/>`).join('')}</trkseg></trk></gpx>`;
// pixels in the blue of the track
const bluePixels = page => page.evaluate(() => {
  const c = document.getElementById('c'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 60 && d[i + 1] > 70 && d[i + 1] < 130 && d[i + 2] > 200) n++;
  return n;
});

test('Track laden, sehen, behalten, entfernen', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#legend')).toBeVisible();
  await expect(page.locator('#status')).toBeHidden();
  expect(await bluePixels(page)).toBe(0);

  await page.getByRole('button', { name: 'Karte: Standpunkt wählen' }).click();
  const choose = async f => { const picker = page.waitForEvent('filechooser'); await page.getByRole('button', { name: 'GPX-Track laden' }).click(); await (await picker).setFiles(f); };
  await choose(file('<gpx></gpx>'));
  await expect(page.locator('#mapHint')).toContainText('Keine Trackpunkte');
  await choose(file(gpx));
  await expect(page.locator('#mapHint')).toContainText(/Meine Tour.*2,1 km/);
  // the whole line is on the screen
  const line = await page.locator('#mapMarks .track').last().boundingBox();
  expect(line.x).toBeGreaterThan(0); expect(line.x + line.width).toBeLessThan(390);
  expect(line.height).toBeGreaterThan(150);

  await page.getByRole('button', { name: 'Karte schließen' }).click();
  expect(await bluePixels(page)).toBeGreaterThan(100);
  await page.reload();
  await expect(page.locator('#legend')).toBeVisible();
  await expect(page.locator('#status')).toBeHidden();
  expect(await bluePixels(page)).toBeGreaterThan(100);

  await page.getByRole('button', { name: 'Karte: Standpunkt wählen' }).click();
  await page.getByRole('button', { name: 'GPX-Track entfernen' }).click();
  await expect(page.locator('#mapMarks .track')).toHaveCount(0);
  await page.getByRole('button', { name: 'Karte schließen' }).click();
  expect(await bluePixels(page)).toBe(0);
});
