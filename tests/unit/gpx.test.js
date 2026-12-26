import { describe, expect, test } from 'vitest';
import { dense, metres, parseGpx, trackLength } from '../../js/gpx.js';
import { trackInView } from '../../js/panorama.js';

const gpx = body => `<?xml version="1.0"?>\n<gpx version="1.1" creator="x">${body}</gpx>`;
const pt = (lat, lon, tag = 'trkpt') => `<${tag} lat="${lat}" lon="${lon}"><ele>1</ele></${tag}>`;

describe('GPX file', () => {
  test('segments stay apart; attribute order, quotes, prefixes and empty elements do not matter', () => {
    expect(parseGpx(gpx(`<trk><trkseg>${pt(47.1, 10.1)}<trkpt lon='10.2' lat='47.2'/></trkseg><trkseg>
      <g:trkpt\n lat="47.3" lon="10.3"></g:trkpt>${pt(47.4, 10.4)}</trkseg></trk>`)))
      .toEqual([[[47.1, 10.1], [47.2, 10.2]], [[47.3, 10.3], [47.4, 10.4]]]);
  });
  test('a planned route counts if there is no track, waypoints and comments never', () => {
    const route = `<rte><name>x</name>${pt(47.1, 10.1, 'rtept')}${pt(47.2, 10.2, 'rtept')}</rte>`;
    expect(parseGpx(gpx(pt(1, 1, 'wpt') + route))).toEqual([[[47.1, 10.1], [47.2, 10.2]]]);
    expect(parseGpx(gpx(route + `<trk><trkseg>${pt(47.5, 10.5)}<!-- ${pt(1, 1)} -->${pt(47.6, 10.6)}</trkseg></trk>`))).toEqual([[[47.5, 10.5], [47.6, 10.6]]]);
  });
  test('points closer than 5 m are dropped, the last one stays', () => {
    const [line] = parseGpx(gpx(`<trk><trkseg>${[0, 1, 2, 3, 4, 5, 6].map(i => pt(47 + i * 2 / 111320, 10)).join('')}</trkseg></trk>`));
    expect(line).toHaveLength(3); // 0, 6 and 12 m
    expect(line[2][0]).toBeCloseTo(47 + 12 / 111320, 5);
  });
  test('nothing usable: an error', () => {
    for (const text of ['', 'hello', gpx(''), gpx(pt(47, 10, 'wpt')), gpx(`<trk><trkseg>${pt(47, 10)}</trkseg></trk>`), gpx(`<trk><trkseg>${pt(147, 10)}${pt('x', 10)}</trkseg></trk>`)]) expect(() => parseGpx(text)).toThrow();
  });
  test('length, and points in between', () => {
    const line = [[47, 10], [47 + 100 / 111320, 10]];
    expect(trackLength([line, line])).toBeCloseTo(200, 3);
    const d = dense(line, 10);
    expect(d).toHaveLength(11);
    expect(metres(d[3], d[4])).toBeCloseTo(10, 3);
  });
});

describe('track in the panorama', () => {
  // looking north from 47/10, eye at 1000 m: flat ground at 900 m, a ridge of 1100 m at 1 km, lower ground behind it
  const TOP = 90, PPD = 8, W = 2880;
  const height = la => { const d = (la - 47) * 111320; return Math.abs(d - 1000) < 30 ? 1100 : 900; };
  const row = d => (TOP - Math.atan((height(47 + d / 111320) - d * d / (2 * 6371000) * .87 - 1000) / d) * 180 / Math.PI) * PPD;
  const column = []; let lowest = 1e9;
  for (let d = 8; d < 5000; d += 4) { const top = Math.round(row(d)); if (top < lowest) { column.push({ d, top }); lowest = top; } }
  const hits = Array.from({ length: W }, () => column);
  const view = (from, to) => trackInView([[[47 + from / 111320, 10], [47 + to / 111320, 10]]], { lat: 47, lon: 10, eye: 1000 }, hits, height);

  test('in front of the ridge visible, behind it not', () => {
    const [line, ...more] = view(200, 3000);
    expect(more).toEqual([]);
    expect(line.length).toBeGreaterThan(75);
    expect(line[0].y).toBeCloseTo(row(200), 1);
    expect(line[0].x % W).toBeCloseTo(0, 3); // north
    expect(view(1200, 3000)).toEqual([]);
  });
  test('beyond the range of the panorama and without elevation data nothing is drawn', () => {
    expect(view(26000, 27000)).toEqual([]);
    expect(trackInView([[[47.002, 10], [47.004, 10]]], { lat: 47, lon: 10, eye: 1000 }, hits, () => NaN)).toEqual([]);
  });
});
