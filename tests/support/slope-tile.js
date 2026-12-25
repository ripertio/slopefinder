// One z14 tile that is an even slope of 38°, rising to the east, so it faces west. Its neighbours are missing.
import { terrariumPng } from './terrain.js';

export const SLOPE = 38, Z = 14, TILE = [Z, 8667, 5735];
const [, X, Y] = TILE;
// the middle of the tile
export const LAT = Math.atan(Math.sinh(Math.PI * (1 - 2 * (Y + .5) / 2 ** Z))) * 180 / Math.PI;
export const LON = (X + .5) / 2 ** Z * 360 - 180;
const metresPerPixel = 40075016 * Math.cos(LAT * Math.PI / 180) / (256 * 2 ** Z);
export const slopeTile = terrariumPng(px => 3000 + (px - 128) * metresPerPixel * Math.tan(SLOPE * Math.PI / 180));
