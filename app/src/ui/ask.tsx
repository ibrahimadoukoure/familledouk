/** Question posée dans une fenêtre de l'application, à la place de la boîte du navigateur. Placée à la racine : utilisable avant l'ouverture du budget. */
import { useEffect, useId, useRef, useState } from 'react'

interface Question { text: string; yes: string; danger: boolean; answer: (ok: boolean) => void }
let put: ((q: Question | null) => void) | null = null, current: Question | null = null
const settle = (ok: boolean) => { const q = current; current = null; put?.(null); q?.answer(ok) }

export const ask = (text: string, yes = 'Continuer', danger = false) => new Promise<boolean>((answer) => {
  current?.answer(false)
  current = { text, yes, danger, answer }
  put?.(current)
})
/** Ferme une question restée ouverte, au verrouillage par exemple. */
export const dismiss = () => settle(false)

export function Ask() {
  const [q, setQ] = useState<Question | null>(null)
  useEffect(() => { put = setQ; return () => { put = null } }, [])
  return q ? <Box key={q.text} q={q} /> : null
}
function Box({ q }: { q: Question }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => { const back = document.activeElement as HTMLElement | null; ref.current?.showModal(); return () => back?.focus?.() }, [])
  return <dialog ref={ref} className="ask" role="alertdialog" aria-labelledby={id} onCancel={(e) => { e.preventDefault(); e.stopPropagation(); settle(false) }}>
    <p id={id}>{q.text}</p>
    <div className="foot"><button type="button" className="soft" autoFocus onClick={() => settle(false)}>Annuler</button><button type="button" className={q.danger ? 'cta stop' : 'cta'} onClick={() => settle(true)}>{q.yes}</button></div>
  </dialog>
}
