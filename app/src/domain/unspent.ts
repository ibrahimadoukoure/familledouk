/**
 * Argent prévu et non utilisé, mois par mois : ce que le coin « Non utilisé » additionne.
 * Mois en cours : seulement ce qui est décidé (poste coché « Non utilisée » ou terminé pour moins que prévu).
 * Mois terminé : tout ce qui reste sur les postes, factures encore dues déduites. Une charge fixe jamais payée est à vérifier et n'est pas comptée.
 */
import { addMonths, monthOf, type ISODate, type Month } from './dates'
import { sum, type Currency } from './money'
import { live } from './engine'
import { closureOf } from './pots'
import { openLeft, quickView } from './quick'
import type { Doc } from './types'

export interface Unspent {
  month: Month; currency: Currency
  items: { categoryId: string; name: string; planned: number; paid: number; left: number; how: 'non utilisée' | 'terminé' | 'reste' }[]
  total: number
  /** Charges fixes sans paiement ni marque : peut-être encore à régler, donc hors du total. */
  check: { categoryId: string; name: string; left: number }[]
  /** Mis dans la Cagnotte à la clôture, ou null si le mois n'est pas clôturé. */
  pot: number | null
}

export function unspent(doc: Doc, month: Month, today: ISODate): Unspent {
  const v = quickView(doc, month, today), over = month < monthOf(today), closure = v.currency === 'XOF' ? closureOf(doc, month) : undefined, released = new Set(closure?.released)
  const items: Unspent['items'] = [], check: Unspent['check'] = []
  if (v.budget === 'propre') for (const l of v.lines) {
    const left = l.left - (l.due ?? 0)
    if (l.planned <= 0 || left <= 0) continue
    const base = { categoryId: l.categoryId, name: l.name, left }
    if (l.unused || l.settled) items.push({ ...base, planned: l.planned, paid: l.paid, how: l.unused ? 'non utilisée' : 'terminé' })
    else if (released.has(l.categoryId) || (over && !(l.fixed && !l.paid))) items.push({ ...base, planned: l.planned, paid: l.paid, how: l.paid ? 'reste' : 'non utilisée' })
    else if (over && openLeft(l)) check.push(base)
  }
  return { month, currency: v.currency, items, total: sum(items.map((i) => i.left)), check, pot: closure ? closure.received : null }
}

/** Les mois qui ont un budget, du plus récent au plus ancien, sans mois à venir. */
export function unspentMonths(doc: Doc, today: ISODate, count = 12): Unspent[] {
  const now = monthOf(today), first = addMonths(now, 1 - count)
  return [...new Set(live(doc.budgets).filter((b) => b.currency === doc.settings.displayCurrency && b.month <= now && b.month >= first).map((b) => b.month))]
    .sort((a, b) => b.localeCompare(a)).map((m) => unspent(doc, m, today)).filter((u) => u.total > 0 || u.pot)
}
