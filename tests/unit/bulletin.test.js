import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test } from 'vitest';
import { loadApp } from '../support/app-logic.js';

const file = readFileSync(new URL('../fixtures/bulletin.json', import.meta.url), 'utf8');
let run;
beforeEach(() => {
  run = loadApp();
  run(`var b=${file}.bulletins[0]`);
});

describe('validity', () => {
  test.each([
    ['2026-01-14T15:59:59Z', false],
    ['2026-01-14T16:00:00Z', true],
    ['2026-01-15T15:59:59Z', true],
    ['2026-01-15T16:00:00Z', false],
  ])('at %s: %s', (now, valid) => {
    expect(run(`validNow(b,Date.parse('${now}'))`)).toBe(valid);
  });

  test('an expired bulletin is not used', () => {
    expect(run('bulletin={b,expired:true}; usableBulletin()')).toBe(null);
  });
});

test('a problem applies only to its aspects and elevations', () => {
  expect(run("problemHits(b.avalancheProblems[0],1600,'N')")).toBe(true);
  expect(run("problemHits(b.avalancheProblems[0],1599,'N')")).toBe(false);
  expect(run("problemHits(b.avalancheProblems[0],1600,'S')")).toBe(false);
});

test('treeline counts as 1600 m as lower and 1900 m as upper bound', () => {
  expect(run("bound('treeline','lower')")).toBe(1600);
  expect(run("bound('treeline','upper')")).toBe(1900);
});

test('aspects are written as a range, also across north', () => {
  expect(run("aspectText(['NW','N','NE','E'],' bis ')")).toBe('NW bis O');
  expect(run("aspectText(['N','S'],' bis ')")).toBe('N, S');
});

test('the danger level can depend on elevation', () => {
  run(`var split={dangerRatings:[{mainValue:'low',elevation:{upperBound:'2000'}},
    {mainValue:'considerable',elevation:{lowerBound:'2000'}}]}`);
  expect(run('levelAt(split,1999)')).toBe(1);
  expect(run('levelAt(split,2000)')).toBe(3);
});

describe('without a usable bulletin all steep slopes are coloured', () => {
  // [slope colours, bare relief, rating layer] for a south slope, which the bulletin does not name
  const colours = slope =>
    run(`$('mode').value='bulletin'; colour({slope:${slope},aspect:180},2000,0,null,true,[])`);

  test.each(['null', '{b,expired:true}'])('bulletin = %s', value => {
    run(`bulletin=${value}`);
    const [slopes, relief, rating] = colours(38);
    expect(slopes).not.toEqual(relief);
    expect(rating).not.toEqual(relief);
  });

  test('with one, the hotspot filter leaves that slope uncoloured', () => {
    run('bulletin={b}');
    const [slopes, relief] = colours(38);
    expect(slopes).toEqual(relief);
  });
});
