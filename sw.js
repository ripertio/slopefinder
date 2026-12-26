// Slopefinder service worker: offline app shell, terrain tiles and region outlines.
// Bulletins and peak names are NOT cached here: the page stores them itself with the time
// they were fetched, so offline it can show their age and never passes an old bulletin as fresh.
const VERSION = 'v17';
const SHELL = 'shell-' + VERSION;      // app files, replaced on every new version
const RUNTIME = 'tiles-runtime';       // tiles from normal viewing, trimmed to MAX_RUNTIME
const SAVED = 'tiles-saved';           // tiles of areas saved for offline use, never trimmed
const DATA = 'data';                   // region outlines
const MAX_RUNTIME = 1500;              // ~150 MB
const MAP = 'map-tiles';               // OpenTopoMap tiles from the map view, trimmed to MAX_MAP
const MAX_MAP = 2000;                  // ~60 MB
const NET_WAIT = 1500;                 // ms to wait for the network when there is a stored copy
const SHELL_FILES = ['./', 'index.html', 'info.html', 'inception.html', 'style.css', 'js/util.js', 'js/theme.js', 'js/risk.js', 'js/terrain.js', 'js/bulletin.js', 'js/panorama.js', 'js/map.js', 'js/heading.js', 'js/gpx.js', 'js/offline.js', 'js/app.js', 'manifest.webmanifest', 'favicon.svg',
  'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icons/panorama.svg', 'icons/ui/settings.svg',
  'icons/ui/collapse.svg', 'icons/ui/aspect-rose.svg', 'icons/ui/elevation.svg', 'icons/ui/compass.svg', 'icons/ui/layers.svg', 'icons/ui/follow.svg', 'icons/ui/map.svg', 'icons/ui/download.svg', 'icons/ui/info.svg', 'icons/ui/track.svg'];
const AWS = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';

const isMapTile = u => /^[abc]\.tile\.opentopomap\.org$/.test(u.hostname);
const isOwnTile = u => u.origin === location.origin && /\/tiles\/\d+\/\d+\/\d+\.png$/.test(u.pathname);
const isTile = u => u.href.startsWith(AWS) || isOwnTile(u);

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll(SHELL_FILES);
    // optional: an app without local tiles or peak list still works
    await Promise.all(['tiles/manifest.json', 'tiles/peaks.json'].map(f => c.add(f).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (isTile(u)) e.respondWith(tile(e));
  else if (isMapTile(u)) e.respondWith(tile(e, MAP, MAX_MAP));
  else if (u.origin === location.origin) e.respondWith(networkFirst(req, SHELL));
  else if (u.hostname === 'regions.avalanches.org') e.respondWith(networkFirst(req, DATA));
  // anything else (bulletins, peak names) goes to the network untouched
});

// Tiles never change for a URL: answer from any cache, otherwise fetch and keep a copy. Own tiles carry the version of
// their build (?v=, see ownTileUrl in js/terrain.js). A copy of another version is used only if the network does not
// deliver in time, so saved fields stay usable; the page removes them once a field is complete (js/offline.js).
async function tile(e, cacheName = RUNTIME, max = MAX_RUNTIME) {
  const req = e.request;
  const hit = await caches.match(req, { ignoreVary: true });
  if (hit) return hit;
  const old = await oldCopy(new URL(req.url));
  const net = fetch(req).then(async res => {
    if (res.ok) {
      const c = await caches.open(cacheName);
      await c.put(req, res.clone());
      if (old?.name === RUNTIME) await c.delete(old.url);
      trim(c, cacheName, max);
    }
    return res;
  });
  if (!old) return net;
  e.waitUntil(net.catch(() => {})); // a late answer still goes into the cache
  try {
    const res = await Promise.race([net, new Promise((_, reject) => setTimeout(reject, NET_WAIT))]);
    if (res.ok) return res;
  } catch {}
  return await (await caches.open(old.name)).match(old.url, { ignoreVary: true }) || net;
}

// Where copies of other versions are: path -> {name, url}. Listed once per version, matching with ignoreSearch is slow.
let others = {};
async function oldCopy(u) {
  if (!isOwnTile(u)) return null;
  if (others.search !== u.search) others = { search: u.search, list: listOthers(u.search) };
  return (await others.list).get(u.pathname);
}
async function listOthers(search) {
  const list = new Map();
  for (const name of [RUNTIME, SAVED]) for (const { url } of await (await caches.open(name)).keys()) {
    const u = new URL(url);
    if (isOwnTile(u) && u.search !== search) list.set(u.pathname, { name, url });
  }
  return list;
}

const puts = {};
async function trim(c, name, max) {
  puts[name] = (puts[name] || 0) + 1;
  if (puts[name] % 50) return;
  const keys = await c.keys(); // insertion order: oldest first
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) await c.delete(k);
}

// Network first, so updates show at once. If the network is slow (mountains) and a copy
// exists, answer from the cache after `timeout`; without a copy keep waiting for the network.
async function networkFirst(req, cacheName, timeout = NET_WAIT) {
  const c = await caches.open(cacheName);
  const net = fetch(req).then(res => {
    if (res.ok) c.put(req, res.clone());
    return res;
  });
  try {
    return await Promise.race([net, new Promise((_, reject) => setTimeout(reject, timeout))]);
  } catch {
    const hit = await c.match(req, { ignoreVary: true }) ||
      (req.mode === 'navigate' ? await c.match('./') : undefined);
    return hit || net;
  }
}

// Offline fields: the page sends the tile URLs, we copy them into SAVED. id: which of the page's requests the reports belong to.
self.addEventListener('message', e => {
  if (e.data?.type === 'save-tiles') e.waitUntil(saveTiles(e.data.urls, e.source, e.data.id));
});

async function saveTiles(urls, client, id) {
  const saved = await caches.open(SAVED);
  let next = 0, done = 0, failed = 0, bytes = 0;
  const report = type => client.postMessage({ type, id, done, failed, bytes, total: urls.length });
  async function worker() {
    while (next < urls.length) {
      const url = urls[next++];
      try {
        let res = await saved.match(url, { ignoreVary: true });
        if (!res) {
          res = await caches.match(url, { ignoreVary: true }) || await fetch(url); // e.g. already viewed (runtime, map tiles)
          if (!res.ok) throw new Error(res.status);
          await saved.put(url, res.clone());
        }
        bytes += (await res.blob()).size;
      } catch {
        failed++;
      }
      if (++done % 10 === 0) report('save-progress');
    }
  }
  await Promise.all(Array.from({ length: 10 }, worker)); // AWS answers slowly (2-3 s a tile), so several at once
  report('save-done');
}
