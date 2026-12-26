// Cases for the recorded results of the three risk methods: bulletins x elevations x aspects on synthetic mountains,
// always through grmAt(), snowcardAt() and slabsAt() as the app calls them.
import { grmAt, slabsAt, snowcardAt } from '../../js/panorama.js';
import { loadTile, tileXY } from '../../js/terrain.js';
import { mountainTile } from './terrain.js';

const level = (mainValue, elevation) => ({ mainValue, elevation });
const problem = (problemType, aspects, elevation, dangerRatingValue) =>
  ({ problemType, aspects, elevation, dangerRatingValue });
const NORTH = ['NW', 'N', 'NE', 'E'];

const BULLETINS = {
  'level 1, no problem': { dangerRatings: [level('low')] },
  'level 2, no problem': { dangerRatings: [level('moderate')] },
  'level 2, old snow north above 1800 m': { dangerRatings: [level('moderate')],
    avalancheProblems: [problem('persistent_weak_layers', NORTH, { lowerBound: '1800' })] },
  'level 1/3 split at the treeline': {
    dangerRatings: [level('low', { upperBound: 'treeline' }), level('considerable', { lowerBound: 'treeline' })],
    avalancheProblems: [problem('wind_slab', ['N', 'NE'], { lowerBound: 'treeline' })] },
  'level 4, wet snow below 2200 m': { dangerRatings: [level('high')],
    avalancheProblems: [problem('wet_snow', undefined, { upperBound: '2200' })] },
  'level 5, band': { dangerRatings: [level('very_high')],
    avalancheProblems: [problem('new_snow', ['S'], { lowerBound: '1500', upperBound: '2300' })] },
  'gliding snow next to wind slab': { dangerRatings: [level('considerable')],
    avalancheProblems: [problem('gliding_snow', ['S'], { upperBound: '2000' }), problem('wind_slab', NORTH, { lowerBound: '2000' })] },
  'gliding snow alone': { dangerRatings: [level('moderate')],
    avalancheProblems: [problem('gliding_snow', ['S', 'W'], { upperBound: '2000' })] },
  'levels per problem': { dangerRatings: [level('considerable')],
    avalancheProblems: [problem('new_snow', ['N'], { lowerBound: '2000' }, 'considerable'), problem('wind_slab', ['S'], { lowerBound: '1600' }, 'moderate')] },
  'no level': { dangerRatings: [] },
};
const ELEVATIONS = [1300, 1599, 1850, 2150, 2900], ASPECTS = [0, 90, 180, 270];
// offsets from the default viewpoint, zoom: slopes from almost flat to over 40°, near and far tiles
const PLACES = [[.0005, .0005, 14], [.0035, .0095, 14], [.0064, .0033, 13], [.002, .0098, 14], [.0066, .0100, 12], [.0045, .0060, 14]];

const FIELDS = {
  grm: ['cls', 'level', 'critical', 'r', 'deg'],
  snowcard: ['cls', 'value', 'level', 'critical', 'r', 'deg'],
  slabs: ['cls', 'risk', 'rr', 'dl', 'msa', 'dce', 'aof'],
};
// JSON has no Infinity (depth inside a problem without elevation bounds)
const pick = (r, fields) => r && (r.stop ? ['stop'] : fields.map(f => Number.isFinite(r[f]) ? +r[f].toFixed(6) : String(r[f])));

// -> { 'bulletin | 1300 m | 0° | place 0': { grm, snowcard, slabs } }
export async function riskResults() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => new Response(mountainTile(...url.match(/(\d+)\/(\d+)\/(\d+)\.png$/).slice(1).map(Number)));
  const at = PLACES.map(([dLat, dLon, z]) => [47.49453 + dLat, 10.44531 + dLon, z]);
  await Promise.all(at.map(async ([la, lo, z]) => {
    const [x, y] = tileXY(la, lo, z).map(Math.floor);
    for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) await loadTile(z, x + i, y + j);
  }));
  globalThis.fetch = realFetch;
  const out = {};
  let n = 0;
  for (const [name, b] of Object.entries(BULLETINS)) {
    for (const h of ELEVATIONS) for (const aspect of ASPECTS) {
      const place = n++ % PLACES.length, args = [b, ...at[place], h, aspect];
      out[`${name} | ${h} m | ${aspect}° | place ${place}`] = {
        grm: pick(grmAt(...args), FIELDS.grm),
        snowcard: pick(snowcardAt(...args), FIELDS.snowcard),
        slabs: pick(slabsAt(...args), FIELDS.slabs),
      };
    }
  }
  return out;
}
