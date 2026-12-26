import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { afterAll, beforeAll, expect, test } from 'vitest';

// a real server that accepts every connection; only '/ok' ever gets an answer
let server, origin;
beforeAll(async () => {
  server = createServer((req, res) => { if (req.url === '/ok') res.end('network'); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

// sw.js with a cache that holds `stored` for every request
function worker(stored) {
  const handlers = {}, cache = { match: async () => stored && new Response(stored), put: async () => {} };
  const code = readFileSync(new URL('../../sw.js', import.meta.url), 'utf8');
  new Function('self', 'caches', 'location', code)(
    { addEventListener: (type, f) => { handlers[type] = f; } }, { open: async () => cache, match: cache.match }, { origin });
  return path => { let answer; handlers.fetch({ request: new Request(origin + path), respondWith: r => { answer = r; } }); return answer; };
}

test('hanging connection: the stored copy comes after 1.5 s', async () => {
  const start = performance.now(), res = await worker('stored')('/style.css'), ms = performance.now() - start;
  expect(await res.text()).toBe('stored');
  expect(ms).toBeGreaterThan(1400);
  expect(ms).toBeLessThan(2500);
});

test('working connection: the network wins over the stored copy', async () => {
  expect(await (await worker('stored')('/ok')).text()).toBe('network');
});

test('hanging connection without a stored copy: keeps waiting for the network', async () => {
  const late = new Promise(done => setTimeout(done, 2000, 'waiting'));
  expect(await Promise.race([worker(null)('/style.css'), late])).toBe('waiting');
});

// ---- terrain tiles: '?v=' is the version of the tile build ----
const tileServer = answer => { // sw.js with real responses in simple caches; answer(url) is the network
  const stores = {}, open = async name => {
    const m = stores[name] ??= new Map(), key = r => typeof r === 'string' ? r : r.url;
    return { match: async r => m.get(key(r))?.clone(), put: async (r, res) => { m.set(key(r), res); }, delete: async r => m.delete(key(r)), keys: async () => [...m.keys()].map(url => ({ url })) };
  };
  const match = async r => { for (const name of Object.keys(stores)) { const hit = await (await open(name)).match(r); if (hit) return hit; } };
  const handlers = {}, code = readFileSync(new URL('../../sw.js', import.meta.url), 'utf8');
  new Function('self', 'caches', 'location', 'fetch', code)(
    { addEventListener: (type, f) => { handlers[type] = f; } }, { open, match }, { origin: 'https://app.test' }, r => answer(r.url));
  const get = path => { let res; handlers.fetch({ request: new Request('https://app.test' + path), respondWith: r => { res = r; }, waitUntil() {} }); return res.then(async r => [r.status, await r.text()]); };
  const store = async (name, path, text) => (await open(name)).put('https://app.test' + path, new Response(text));
  return { get, store, paths: name => [...stores[name]?.keys() ?? []].map(u => u.replace('https://app.test', '')) };
};
const T = '/tiles/14/1/2.png', hanging = () => new Promise(() => {});

test('tile of the current version: from the cache, without the network', async () => {
  const sw = tileServer(() => { throw new Error('asked the network'); });
  await sw.store('tiles-saved', T + '?v=2', 'new');
  expect(await sw.get(T + '?v=2')).toEqual([200, 'new']);
});

test.each(['', '?v=1'])('older tile (%s): replaced by the new one', async old => {
  const sw = tileServer(async () => new Response('new'));
  await sw.store('tiles-runtime', T + old, 'old');
  expect(await sw.get(T + '?v=2')).toEqual([200, 'new']);
  expect(sw.paths('tiles-runtime')).toEqual([T + '?v=2']);
});

test.each([
  ['offline', async () => { throw new TypeError('offline'); }],
  ['the server has an error', async () => new Response('', { status: 503 })],
  ['the connection hangs', hanging],
])('older saved tile is used and kept: %s', async (_, network) => {
  const sw = tileServer(network), start = performance.now();
  await sw.store('tiles-saved', T, 'old');
  expect(await sw.get(T + '?v=2')).toEqual([200, 'old']);
  expect(performance.now() - start).toBeLessThan(2500);
  expect(sw.paths('tiles-saved')).toEqual([T]);
});

test('a new tile that comes late is kept for the next time', async () => {
  const sw = tileServer(async () => { await new Promise(done => setTimeout(done, 1700)); return new Response('new'); });
  await sw.store('tiles-saved', T + '?v=1', 'old');
  expect(await sw.get(T + '?v=2')).toEqual([200, 'old']);
  await new Promise(done => setTimeout(done, 400));
  expect(await sw.get(T + '?v=2')).toEqual([200, 'new']);
  expect(sw.paths('tiles-saved')).toEqual([T + '?v=1']); // the field is replaced as a whole by the page
});
