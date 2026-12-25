// Synthetic terrain tiles in terrarium encoding, so no test needs real elevation data.
import { crc32, deflateSync } from 'node:zlib';

const VIEWPOINT = { lat: 47.49453, lon: 10.44531 }; // the app's default position

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

// 256x256 RGB PNG; heightAt(px, py) in metres
export function terrariumPng(heightAt) {
  const raw = Buffer.alloc(256 * (256 * 3 + 1)); // each row starts with filter type 0
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const v = Math.round((heightAt(x, y) + 32768) * 256);
    raw.writeUIntBE(v, y * 769 + 1 + x * 3, 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(256, 0);
  ihdr.writeUInt32BE(256, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Regular peaks (1950 m) and hollows (1050 m), slopes up to ~43°; the viewpoint stands on a peak,
// the next one to the south-west (the default view) is 1.5 km west and 1.5 km south.
const WAVE = 3000;
const mountains = (east, north) =>
  1500 + 450 * Math.cos(2 * Math.PI * east / WAVE) * Math.cos(2 * Math.PI * north / WAVE);

const cache = new Map();
export function mountainTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!cache.has(key)) {
    const n = 2 ** z, kLon = 111320 * Math.cos(VIEWPOINT.lat * Math.PI / 180);
    cache.set(key, terrariumPng((px, py) => {
      const lon = (x + (px + .5) / 256) / n * 360 - 180;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + (py + .5) / 256) / n))) * 180 / Math.PI;
      return mountains((lon - VIEWPOINT.lon) * kLon, (lat - VIEWPOINT.lat) * 111320);
    }));
  }
  return cache.get(key);
}
