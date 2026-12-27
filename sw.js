/* Réseau d'abord : la dernière version publiée s'affiche ; sans connexion, la copie gardée prend le relais.
   Aucune donnée financière ne passe ici : seuls les fichiers de l'application sont mis en cache. */
const CACHE = 'gestion-douk-family'
const FILES = self.FICHIERS ?? ['./', 'manifest.webmanifest', 'icone-192.png', 'icone-512.png']
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); self.skipWaiting() })
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  const page = e.request.mode === 'navigate'
  // Les autres pages du dossier ne doivent pas remplacer la copie de l'application.
  const app = new URL('./', self.location).pathname
  if (page && ![app, app + 'index.html'].includes(new URL(e.request.url).pathname)) return
  const key = page ? './' : e.request
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy))) }
    return r
  }).catch(async () => (await caches.match(key)) ?? Response.error()))
})
