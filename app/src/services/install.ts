/** Installation et usage hors connexion, seulement quand la page est servie par un site (pas un fichier ouvert localement). */
export function installable() {
  if (!location.protocol.startsWith('http')) return
  for (const [rel, href] of [['manifest', 'manifest.webmanifest'], ['icon', 'icone-192.png'], ['apple-touch-icon', 'icone-192.png']]) {
    const link = document.createElement('link')
    link.rel = rel!; link.href = href!
    document.head.append(link)
  }
  void navigator.serviceWorker?.register('sw.js').catch(() => {})
}
