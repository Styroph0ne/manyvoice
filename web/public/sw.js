// Keeps a copy of the app on this device, so it still opens if the website it came from is blocked.
const NAME = 'manyvoice-app';
const HOME = new URL('./', location.href).href;
const EXTRAS = ['icon.svg', 'app.webmanifest'].map((f) => HOME + f);

async function refresh() {
  const cache = await caches.open(NAME);
  const [page, list] = await Promise.all([fetch(HOME, { cache: 'no-cache' }), fetch(HOME + 'files.json', { cache: 'no-cache' })]);
  if (!page.ok || !list.ok) return;
  const files = new Set((await list.json()).map((f) => HOME + f));
  // If the site is being updated at this moment, the two may not match. Keep the old copy and try next time.
  for (const f of (await page.clone().text()).match(/assets\/[\w.-]+/g) ?? []) if (!files.has(HOME + f)) return;
  await cache.addAll([...files, ...EXTRAS]);
  await cache.put(HOME, page);
  for (const old of await cache.keys()) if (old.url.startsWith(HOME + 'assets/') && !files.has(old.url)) await cache.delete(old);
}

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(refresh()); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = e.request.url.split(/[?#]/)[0];
  if (e.request.method !== 'GET' || !url.startsWith(HOME)) return;
  if (e.request.mode === 'navigate') {
    // Try the site first, but don't wait long: a blocked site often just never answers.
    e.respondWith(fetch(e.request, { signal: AbortSignal.timeout(4000) }).then((r) => {
      if (!r.ok) throw new Error('unavailable');
      e.waitUntil(refresh().catch(() => {}));
      return r;
    }).catch(async () => (await caches.match(HOME)) ?? Response.error()));
  } else if (url.startsWith(HOME + 'assets/') || EXTRAS.includes(url)) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit ?? fetch(e.request)));
  }
});
