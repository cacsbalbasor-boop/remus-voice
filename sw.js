/* Keeps the app itself on the phone, so it opens without internet. The voice is kept by engine.mjs. */
const NAME = 'remus-1ac017e5b4', SHELL = ['./', 'engine.mjs', 'worker.mjs', 'voice.mjs', 'clean.mjs', 'wav.mjs', 'ort.mjs', 'lame.mjs', 'files.json', 'manifest.webmanifest', 'LICENSES.txt', 'icons/180.png', 'icons/192.png', 'fonts/marcellus.woff2', 'fonts/commissioner.woff2'];
addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(SHELL.map(u => new Request(u, { cache:'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k.startsWith('remus-') && k !== NAME).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/data/')) return;
  e.respondWith(caches.open(NAME).then(c => c.match(e.request, { ignoreSearch:true })).then(hit => hit || fetch(e.request)));
});
