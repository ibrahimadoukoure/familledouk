/**
 * Nouvelle version publiée. Une page laissée ouverte ne se recharge pas seule : le numéro en ligne (`version.json`) est comparé
 * au sien à l'ouverture, au retour sur la page, au retour du réseau et toutes les dix minutes.
 */
import { useEffect, useRef, useState } from 'react'

declare const __VERSION__: string
/** Numéro de cette construction, lu dans package.json. */
export const CURRENT = __VERSION__
const TRIED = 'dk-maj'

/** `a` est-elle plus récente que `b` ? Un numéro illisible ne l'est jamais. */
export function newer(a: unknown, b: string): boolean {
  if (typeof a !== 'string' || !/^\d+(\.\d+){1,2}$/.test(a)) return false
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}
async function published(): Promise<string | null> {
  try {
    const r = await fetch('version.json', { cache: 'no-store' }), v = r.ok ? ((await r.json()) as { version?: unknown }).version : null
    return newer(v, CURRENT) ? (v as string) : null
  } catch { return null /* hors connexion, ou page déposée sans ce fichier */ }
}
/** Recharge la page. Les saisies enregistrées sont déjà sur l'appareil, chiffrées. */
export function reloadTo(version: string) {
  try { sessionStorage.setItem(TRIED, version) } catch { /* stockage refusé */ }
  location.reload()
}
const tried = (version: string) => { try { return sessionStorage.getItem(TRIED) === version } catch { return true } }

/**
 * Version plus récente en ligne, ou null. `idle` : aucun budget ouvert ni préparé. La page se recharge alors d'elle-même,
 * une seule fois par version, sauf si quelque chose a été tapé sur l'écran d'entrée.
 */
export function useUpdate(idle: boolean): string | null {
  const [found, setFound] = useState<string | null>(null), typed = useRef(false)
  useEffect(() => {
    if (!location.protocol.startsWith('http')) return
    let last = 0
    const look = () => { if (document.hidden || Date.now() - last < 30_000) return; last = Date.now(); void published().then((v) => v && setFound(v)) }
    look()
    const t = setInterval(look, 600_000), back: [EventTarget, string][] = [[document, 'visibilitychange'], [window, 'pageshow'], [window, 'online']]
    back.forEach(([on, e]) => on.addEventListener(e, look))
    return () => { clearInterval(t); back.forEach(([on, e]) => on.removeEventListener(e, look)) }
  }, [])
  useEffect(() => {
    typed.current = false
    if (!idle) return
    const mark = () => { typed.current = true }
    document.addEventListener('input', mark, true)
    return () => document.removeEventListener('input', mark, true)
  }, [idle])
  useEffect(() => { if (found && idle && !typed.current && !tried(found)) reloadTo(found) }, [found, idle])
  return found
}
