import { describe, expect, test } from 'vitest';
import { angleDiff, cameraAzimuth, cameraElevation, declination, tracker, wrap360 } from '../../js/heading.js';

const near = (actual, expected, tolerance = .01) => expect(Math.abs(angleDiff(actual, expected)), `${actual} is about ${expected}`).toBeLessThan(tolerance);

test('angles: 0 to 360, differences the short way round, also across north', () => {
  expect([-1, 0, 359, 360, 725].map(wrap360)).toEqual([359, 0, 359, 0, 5]);
  expect(angleDiff(1, 359)).toBe(2);
  expect(angleDiff(359, 1)).toBe(-2);
  expect(angleDiff(0, 359.5)).toBe(.5);
  expect(angleDiff(90, 80)).toBe(10);
  expect(Math.abs(angleDiff(180, 0))).toBe(180);
});

// alpha: turned to the left, beta: 0 flat, 90 upright, gamma: rolled to the right
describe('direction the back of the phone points to', () => {
  test.each([
    ['upright', 0, 90, 0, 0, 0],
    ['upright, turned left to the west', 90, 90, 0, 0, 270],
    ['upright, just left of north', 1, 90, 0, 0, 359],
    ['upright, just right of north', 359, 90, 0, 0, 1],
    ['held as for reading', 90, 45, 0, 0, 270],
    ['pointed above the horizon', 90, 120, 0, 0, 270],
    ['flat on the table: the upper edge of the screen', 90, 0, 0, 0, 270],
    ['flat, screen in landscape', 0, 0, 0, 90, 90],
    ['landscape, upper edge of the phone to the left', 90, 0, -90, 90, 0],
    ['landscape, upper edge of the phone to the right', 270, 0, 90, 270, 0],
  ])('%s', (_, alpha, beta, gamma, screen, expected) => near(cameraAzimuth(alpha, beta, gamma, screen), expected));

  test('raising the phone from flat to upright does not turn the view', () => {
    for (let beta = 0; beta <= 130; beta += 5) near(cameraAzimuth(30, beta, 0, 0), 330);
  });
});

test('declination agrees with the World Magnetic Model 2025 within 0.15°', () => {
  for (const [lat, lon, year, d] of [[47.49453, 10.44531, 2026, 3.98], [47.8, 13, 2027, 4.66], [46, 7.7, 2026, 3.31], [48.1, 11.6, 2029, 4.62], [44, 6, 2025, 2.76]])
    expect(Math.abs(declination(lat, lon, Date.UTC(year, 0, 1)) - d), `${lat} ${lon} ${year}`).toBeLessThan(.15);
});

test('tilt of the camera: horizon 0°, up positive, in portrait and landscape', () => {
  for (const [beta, gamma, el] of [[90, 0, 0], [70, 0, -20], [115, 0, 25], [0, 0, -90], [0, -90, 0], [0, -70, -20], [0, 110, 20]])
    expect(cameraElevation(beta, gamma), `${beta} ${gamma}`).toBeCloseTo(el, 6);
});

describe('smoothed heading from the sensor events', () => {
  const absolute = az => ({ absolute: true, alpha: wrap360(-az), beta: 80, gamma: 0 }); // Android
  const run = (follow, events, dt = 1 / 60) => events.map((e, i) => follow(e, 0, i * dt * 1000).az);

  test('without a compass there is no heading', () => {
    const follow = tracker();
    expect(follow({ absolute: false, alpha: 10, beta: 80, gamma: 0 }, 0, 0)).toBeNull(); // relative only
    expect(follow({ absolute: true, alpha: null, beta: null, gamma: null }, 0, 0)).toBeNull(); // no sensor
    expect(follow({ absolute: false, alpha: 10, beta: 20, gamma: 0, webkitCompassHeading: 50, webkitCompassAccuracy: -1 }, 0, 0)).toBeNull(); // not calibrated
  });
  test('the first value counts at once', () => near(tracker()(absolute(123), 0, 0).az, 123));
  test('trembling by 3° becomes less than 1°, also around north', () => {
    for (const centre of [90, 0]) {
      const noise = i => 3 * Math.sin(i * 2.4) * Math.cos(i * 1.7), out = run(tracker(), Array.from({ length: 300 }, (_, i) => absolute(centre + noise(i))));
      for (const v of out.slice(60)) near(v, centre, 1);
    }
  });
  test('a quick turn is followed within half a second', () => {
    const out = run(tracker(), Array.from({ length: 31 }, (_, i) => absolute(i ? 100 : 10)));
    near(out.at(-1), 100, 5);
  });
  test('from 359° to 0° it goes the short way', () => {
    for (const [from, to] of [[355, 5], [5, 355]]) {
      const out = run(tracker(), Array.from({ length: 120 }, (_, i) => absolute(i ? to : from)));
      for (const v of out) expect(Math.abs(angleDiff(v, 0))).toBeLessThanOrEqual(5.01);
      near(out.at(-1), to, .5);
    }
  });
  test('iPhone: angles start anywhere, the compass gives north; upright the last good compass value holds', () => {
    const follow = tracker(), event = (beta, compass) => ({ absolute: false, alpha: 200, beta, gamma: 0, webkitCompassHeading: compass, webkitCompassAccuracy: 10 });
    near(follow(event(30, 30), 0, 0).az, 30);
    for (let i = 1; i < 200; i++) near(follow(event(95, 210), 0, i * 16).az, 30, .5); // past upright the compass can flip
  });
  test('iPhone: switched on while upright it uses the compass, and corrects itself in a better position', () => {
    const follow = tracker(), event = (beta, compass) => ({ absolute: false, alpha: 200, beta, gamma: 0, webkitCompassHeading: compass, webkitCompassAccuracy: 10 });
    near(follow(event(85, 40), 0, 0).az, 40);
    let v; for (let i = 1; i < 300; i++) v = follow(event(40, 30), 0, i * 16).az;
    near(v, 30, 1);
  });
  test('the tilt is smoothed and followed as well', () => {
    const follow = tracker(), at = (el, i) => follow({ absolute: true, alpha: 0, beta: 90 + el, gamma: 0 }, 0, i * 16).el;
    expect(at(-10, 0)).toBeCloseTo(-10, 6);
    let v; for (let i = 1; i < 200; i++) { v = at(-10 + 3 * Math.sin(i * 2.4), i); if (i > 60) expect(Math.abs(v + 10)).toBeLessThan(1); }
    for (let i = 200; i < 300; i++) v = at(20, i);
    expect(Math.abs(v - 20)).toBeLessThan(.5);
  });
});
