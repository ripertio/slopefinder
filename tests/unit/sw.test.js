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
