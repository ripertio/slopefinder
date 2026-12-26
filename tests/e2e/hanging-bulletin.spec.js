import { readFileSync } from 'node:fs';
import { test, expect } from './test-data.js';

const { bulletins } = JSON.parse(readFileSync(new URL('../fixtures/bulletin.json', import.meta.url), 'utf8'));

// the first address answers late (404), all others never: the limit of 5 s holds for all of them together
async function hang(page) {
  let first = true;
  await page.route('**/eaws_bulletins/**', async route => {
    if (!first) return; // never answered
    first = false;
    await new Promise(done => setTimeout(done, 3000));
    await route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' } });
  });
}
// milliseconds from the first request to the chip text, measured in the page: the calculation of the panorama delays checks from outside
async function waited(page, text) {
  await page.addInitScript(source => {
    const fetchNow = window.fetch;
    window.fetch = (url, ...rest) => { if (String(url).includes('eaws_bulletins')) window.asked ??= performance.now(); return fetchNow(url, ...rest); };
    new MutationObserver(() => { if (window.asked && new RegExp(source).test(document.getElementById('chipTxt')?.textContent)) window.shown ??= performance.now(); })
      .observe(document, { subtree: true, childList: true, characterData: true });
  }, text.source);
  await page.goto('/');
  await expect(page.locator('#status')).toBeHidden(); // the panorama is finished as well
  await expect(page.locator('#chipTxt')).toHaveText(text);
  return page.evaluate(() => window.shown - window.asked);
}
const LIMIT = 6500; // 5 s and some reserve for a busy computer

test('Lagebericht-Abruf hängt: nach 5 s erscheint der gespeicherte Bericht mit Alter', async ({ page }) => {
  await hang(page);
  await page.addInitScript(list => localStorage.setItem('bulletins:DE-BY',
    JSON.stringify({ fetchedAt: Date.parse('2026-01-15T06:00:00Z'), bulletins: list })), bulletins);
  expect(await waited(page, /Stand vor \d+ h/)).toBeLessThan(LIMIT);
  await expect(page.locator('#chipTxt')).toBeVisible();
  await expect(page.locator('#chipLvl')).toHaveText('2');
  await expect(page.locator('#chipDate')).toHaveText(/gültig bis/);
});

test('Lagebericht-Abruf hängt, nichts gespeichert: Hinweis statt endlosem Laden', async ({ page }) => {
  await hang(page);
  expect(await waited(page, /Kein gültiger Lagebericht/)).toBeLessThan(LIMIT);
  await page.locator('#chip').click();
  await expect(page.locator('dialog[open]')).toContainText('Keine Verbindung');
});
