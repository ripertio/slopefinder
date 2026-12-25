// Munter and SLABS must keep giving the results recorded in fixtures/risk-results.json (25 Dec 2026, before
// the calculation moved to js/risk.js). After an intended change: UPDATE_RISK=1 npm run test:unit, check the diff.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { riskResults } from '../support/risk-cases.js';

const FILE = new URL('../fixtures/risk-results.json', import.meta.url);

test('Munter and SLABS give the recorded results', async () => {
  const now = await riskResults();
  if (process.env.UPDATE_RISK) {
    const lines = Object.entries(now).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
    writeFileSync(FILE, `{\n${lines.join(',\n')}\n}\n`);
  }
  const recorded = JSON.parse(readFileSync(FILE, 'utf8'));
  expect(Object.keys(now)).toEqual(Object.keys(recorded));
  // sin, atan and exp can differ in the last digit between platforms
  const close = (a, b) => a === b || Math.abs(a - b) < 1e-5;
  const changed = Object.keys(now).filter(key => Object.keys(recorded[key]).some(method => {
    const a = now[key][method], b = recorded[key][method];
    return a === null || b === null ? a !== b : a.length !== b.length || a.some((v, i) => !close(v, b[i]));
  }));
  expect(changed.map(key => ({ key, now: now[key], recorded: recorded[key] }))).toEqual([]);
});
