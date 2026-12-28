import { createContext, useContext } from 'react'
import { InvalidError, type Clock } from '../domain/commands'
import type { Consolidated } from '../domain/engine'
import { format } from '../domain/money'
import type { Filters } from '../domain/journal'
import type { Month } from '../domain/dates'
import type { Doc, Errors } from '../domain/types'
import type { Device } from '../services/cloud'
import type { Store } from '../services/vault'

export const APP = 'Douk Family'

export type View = 'tableau' | 'simple' | 'epargne' | 'accueil' | 'journal' | 'revenus' | 'charges' | 'budget' | 'comptes' | 'projets' | 'dettes' | 'bilan' | 'vie' | 'devises' | 'categories' | 'reglages'
export interface App {
  doc: Doc; today: string; month: Month; view: View
  setMonth(m: Month): void
  /** Filtres d'ouverture des opérations, posés depuis un graphique ou une enveloppe. */
  filters: Filters
  go(v: View, filters?: Filters): void
  /** Calcule, enregistre puis affiche. Renvoie les erreurs de saisie, ou null si l'écriture est confirmée. */
  mutate(fn: (doc: Doc, clock: Clock) => Doc, done?: string, snapshot?: string, undo?: () => void): Promise<Errors | null>
  show(form: React.ReactNode): void
  close(): void
  /** `undo` ajoute un bouton « Annuler » au message. */
  toast(text: string, undo?: () => void): void
  lock(): void
  session: Store
  /** Relit le budget partagé, applique une version plus récente et renvoie les appareils autorisés. */
  sync(): Promise<Device[]>
  /** Affiche la version que la session vient de rendre. */
  refresh(doc: Doc): void
  /** Salaires, soldes et épargne cachés à l'écran. Vrai à chaque ouverture. */
  hidden: boolean; setHidden(v: boolean): void
}
export const Ctx = createContext<App | null>(null)
export const useApp = () => useContext(Ctx)!
export const errorsOf = (e: unknown): Errors => (e instanceof InvalidError ? e.errors : { _: e instanceof Error && e.message ? e.message : 'Enregistrement non confirmé. Réessayez.' })

/** Total consolidé, avec les montants sans taux affichés à part. */
export function Total({ v }: { v: Consolidated }) {
  const only = v.missing.length && !v.total
  return <>
    {!only && <span className="nb">{format(v.total, v.currency)}</span>}
    {v.missing.map((m) => <span key={m.currency} className={only ? 'nb' : 'missing'}>{only ? '' : '+ '}{format(m.amount, m.currency)}{only ? '' : ' (sans taux)'}</span>)}
  </>
}
