/** Salaires, soldes et épargne : cachés à l'ouverture, affichés à la demande. Le choix ne survit pas à la fermeture. */
import type { ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { DOTS } from '../domain/mask'
import { useApp } from './state'

export function Secret({ children }: { children: ReactNode }) {
  return useApp().hidden ? <span className="masked"><span aria-hidden>{DOTS}</span><span className="sr">montant masqué</span></span> : <>{children}</>
}
export function EyeButton({ className = '' }: { className?: string }) {
  const { hidden, setHidden } = useApp(), Icon = hidden ? Eye : EyeOff, label = hidden ? 'Afficher les montants masqués' : 'Masquer les montants'
  return <button type="button" className={'icon eye ' + className} aria-label={label} title={label} onClick={() => setHidden(!hidden)}><Icon /></button>
}
/** Graphique ou tableau qui révélerait un revenu : remplacé par un seul bouton. */
export function Veil({ children }: { children: ReactNode }) {
  const { hidden, setHidden } = useApp()
  return hidden ? <button type="button" className="veil" onClick={() => setHidden(false)}><Eye /><span>Afficher les montants</span></button> : <>{children}</>
}
