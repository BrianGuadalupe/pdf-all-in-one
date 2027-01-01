// Keeps a copy of the app in the device, so that it opens without connection.
// A new version is saved next to the one in use, which does not change until the person says so.
// The build (scripts/worker.mjs) fills in RELEASE. The messages must stay as they are: old versions of the page use them.
const RELEASE = {"id":"96413505b3a3","version":"9","news":"Ahora puedes corregir párrafos enteros, leer el texto de un escaneo e instalar la app para usarla sin conexión.","files":{"./":"eb9a80322a0e99910c571ed17a90bb5fc828c6432dd066cffd8817750b1eeb1f","manifest.webmanifest":"e87bd13342898633934ec26d0ed3040c19dea6378598fa7bbcb5ab21aafc77c5","icons/icon-192.png":"6c75369ceea3848484eefe62f9919405c5306c8304872a25c003b426c93c1d0a","icons/icon-512.png":"d260787fe28a15623838db9fd75253c31caa4e4da5e0e728d4c235f8dbd1d45b","icons/icon-maskable-512.png":"0f2369b2cdde652711f863ec1b6c081efa90b8f931bb5ac695f5d773850b016e"}};

const PREFIX = 'pdf-toolkit-', ROOT = new URL('./', self.location).href;
const cacheOf = id => PREFIX + id;

// ── Which version is in use ──
const NOTE = new URL('in-use', ROOT).href;
const notes = () => caches.open(`${PREFIX}notes`);
const inUse = async () => (await (await notes()).match(NOTE))?.text();
const use = async id => (await notes()).put(NOTE, new Response(id));

async function save() {
  const cache = await caches.open(cacheOf(RELEASE.id));
  await Promise.all(Object.entries(RELEASE.files).map(async ([path, hash]) => {
    const response = await fetch(new URL(path, ROOT), { cache: 'reload' });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    // Right after publishing, the server may still give an old file. The browser will try again later.
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer()));
    if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== hash) throw new Error(`${path} no es de esta versión`);
    await cache.put(new URL(path, ROOT), response);
  }));
}

async function clean() {
  const keep = [`${PREFIX}notes`, `${PREFIX}reader`, cacheOf(RELEASE.id), cacheOf(await inUse())];
  await Promise.all((await caches.keys()).filter(name => name.startsWith(PREFIX) && !keep.includes(name)).map(name => caches.delete(name)));
}

self.addEventListener('install', e => e.waitUntil(save().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  const id = await inUse();
  if (!id || !(await caches.has(cacheOf(id)))) await use(RELEASE.id);
  await clean();
  await self.clients.claim();
})()));

self.addEventListener('message', e => e.waitUntil((async () => {
  if (e.data === 'update') { await use(RELEASE.id); await clean(); }
  const id = await inUse();
  e.ports[0]?.postMessage({ pending: !!id && id !== RELEASE.id, version: RELEASE.version, news: RELEASE.news });
})()));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const path = url.href.startsWith(ROOT) ? url.href.slice(ROOT.length).replace(/[?#].*$/, '').replace(/^index\.html$/, '') : null;
  if (e.request.method !== 'GET' || path === null || !(path === '' || path in RELEASE.files)) return;
  e.respondWith((async () => {
    const id = await inUse(), cache = id && await caches.has(cacheOf(id)) ? await caches.open(cacheOf(id)) : null;
    return (await cache?.match(new URL(path || './', ROOT))) ?? fetch(e.request);
  })());
});
