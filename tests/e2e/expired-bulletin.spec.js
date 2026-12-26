import { readFileSync } from 'node:fs';
import { test, expect } from './test-data.js';

const file = JSON.parse(readFileSync(new URL('../fixtures/bulletin.json', import.meta.url), 'utf8'));
const panorama = page => page.locator('#c').evaluate(c => c.toDataURL());
const AFTER = '2026-01-15T17:30:00Z'; // the bulletin was valid until 16:00 UTC
const comeBack = async page => {
  await page.clock.setFixedTime(AFTER);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
};
async function open(page) {
  await page.addInitScript(() => localStorage.setItem('layer', '"grm"'));
  await page.goto('/');
  await expect(page.locator('#chipLvl')).toHaveText('2');
  await expect(page.locator('#status')).toBeHidden();
  await expect(page.locator('#chipWarn')).toBeHidden();
  return panorama(page);
}
const risk = page => page.locator('#legend .lg-grm'), slopes = page => page.locator('#legend').getByText('30–35°');

test('Bericht läuft bei offener App ab, kein neuer: deutliche Warnung, keine Risikofarben mehr', async ({ page }) => {
  const before = await open(page);
  await page.locator('#c').click({ position: { x: 195, y: 480 } });
  await expect(page.locator('#info')).toContainText('GRM');
  await page.route('**/eaws_bulletins/**', route => route.abort());
  await comeBack(page);
  await expect(page.locator('#chipTxt')).toHaveText(/^Lagebericht abgelaufen/);
  await expect(page.locator('#chipWarn')).toHaveText('Kein neuer verfügbar: alle Steilhänge gelten als kritisch');
  await expect(page.locator('#chipWarn')).toBeVisible();
  await expect(page.locator('#chipDate')).toHaveText(/Stand vor 26 h · abgelaufen .*17:00/);
  await expect(page.locator('#chip')).toHaveClass(/warn/);
  await expect(page.locator('#chip')).toHaveAttribute('aria-label', /abgelaufen/);
  await expect(risk(page)).toBeHidden();
  await expect(slopes(page)).toBeVisible();
  await expect(page.locator('#info')).toBeHidden(); // its rating was from the old bulletin
  expect(await panorama(page)).not.toBe(before);
  await page.locator('#chip').click();
  await expect(page.locator('#bull')).toContainText('Abgelaufen seit');
});

test('Bericht läuft bei offener App ab: der neue wird geladen', async ({ page }) => {
  await open(page);
  const next = structuredClone(file);
  next.bulletins[0].validTime = { startTime: '2026-01-15T16:00:00Z', endTime: '2026-01-16T16:00:00Z' };
  next.bulletins[0].dangerRatings[0].mainValue = 'considerable';
  await page.route('**/2026-01-16-DE-BY.de.json', route => route.fulfill({ json: next, headers: { 'access-control-allow-origin': '*' } }));
  await comeBack(page);
  await expect(page.locator('#chipLvl')).toHaveText('3');
  await expect(page.locator('#chipDate')).toHaveText(/gültig bis 16\.0?1\..*17:00/);
  await expect(page.locator('#chipWarn')).toBeHidden();
  await expect(page.locator('#chip')).not.toHaveClass(/warn/);
  await expect(risk(page)).toBeVisible();
});
