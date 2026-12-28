/** Le seul bouton « Enregistrer » des écrans : en bas, au-dessus du menu et du clavier. */
import { useEffect, useRef, type ReactNode } from 'react'

export function SaveBar({ children, now = false, tone = '', alert = false }: { children: ReactNode; /** Saisie en cours : passe devant l'état du partage. */ now?: boolean; tone?: string; alert?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  // Un clavier de téléphone recouvre le bas de la page sans la réduire : la barre remonte d'autant.
  useEffect(() => {
    const v = window.visualViewport
    if (!v) return
    const place = () => { const hidden = v.scale > 1.05 ? 0 : Math.round(innerHeight - v.height - v.offsetTop), el = ref.current; if (!el) return; el.classList.toggle('lifted', hidden > 120); el.style.setProperty('--clavier', (hidden > 120 ? hidden : 0) + 'px') }
    place(); v.addEventListener('resize', place); v.addEventListener('scroll', place)
    return () => { v.removeEventListener('resize', place); v.removeEventListener('scroll', place) }
  }, [])
  return <div ref={ref} className={`savebar ${now ? 'now' : 'idle'} ${tone}`} role={alert ? 'alert' : 'group'} aria-label="Enregistrement">{children}</div>
}
