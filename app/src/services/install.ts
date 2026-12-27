/** La page peut être déposée seule, sans `sw.js` : certains hébergeurs renvoient alors une page HTML à sa place. On vérifie avant d'enregistrer. */
async function offlineCopy() {
  if (navigator.serviceWorker?.controller) return void navigator.serviceWorker.register('sw.js').catch(() => {})
  try {
    const r = await fetch('sw.js', { method: 'HEAD', cache: 'no-store' })
    if (r.ok && /javascript/.test(r.headers.get('content-type') ?? '')) await navigator.serviceWorker?.register('sw.js')
  } catch { /* hors connexion : le service déjà installé continue */ }
}
/** Installation et usage hors connexion, seulement quand la page est servie par un site (pas un fichier ouvert localement). */
export function installable() {
  if (!location.protocol.startsWith('http')) return
  for (const [rel, href] of [['manifest', 'manifest.webmanifest'], ['icon', 'icone-192.png'], ['apple-touch-icon', 'icone-192.png']]) {
    const link = document.createElement('link')
    link.rel = rel!; link.href = href!
    document.head.append(link)
  }
  void offlineCopy()
}
