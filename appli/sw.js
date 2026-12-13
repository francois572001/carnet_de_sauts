// Service worker : met l'appli en cache pour qu'elle marche sans connexion.
// Changer VERSION à chaque mise à jour de l'appli.
const VERSION = 'carnet-v1.2.1';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

// Installation : télécharge une version fraîche de tous les fichiers (sans le cache HTTP).
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Copie locale d'abord : l'appli s'ouvre instantanément, même sans réseau ou avec un réseau faible.
// En arrière-plan, la version en ligne est récupérée et servira à l'ouverture suivante.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(e.request, { ignoreSearch: true });
    // 'no-cache' : redemande toujours au serveur s'il y a du nouveau (évite la copie de 10 min du navigateur)
    const network = fetch(e.request.url, { cache: 'no-cache' })
      .then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; })
      .catch(() => null);
    if (cached) { e.waitUntil(network); return cached; }
    return (await network) || (await cache.match('index.html')) || Response.error();
  })());
});
