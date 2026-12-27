/**
 * Inventaire unique des dépenses dues : factures ouvertes et échéances non confirmées, retards compris.
 * « Mon mois », la prévision, le coach et l'assistant s'en servent, pour qu'aucune charge connue ne manque à l'un d'eux.
 */
import { sum, type Currency } from './money'
import { lastDay, monthOf, type ISODate, type Month } from './dates'
import { dueOf, live, remaining } from './engine'
import { pending } from './recurring'
import type { Doc } from './types'

export interface Due { key: string; title: string; date: ISODate; amount: number; categoryId: string }

/** Le mois en cours reprend les retards des mois précédents ; un autre mois se limite à ses propres échéances. */
export function dues(doc: Doc, month: Month, today: ISODate, currency: Currency, until: ISODate = lastDay(month)): Due[] {
  const from = month === monthOf(today) ? '1950-01-01' : month + '-01'
  return [
    ...live(doc.entries).filter((e) => e.kind === 'depense' && e.currency === currency && remaining(e) > 0 && dueOf(e) >= from && dueOf(e) <= until)
      .map((e) => ({ key: e.id, title: e.title, date: dueOf(e), amount: remaining(e), categoryId: e.categoryId })),
    ...pending(doc, from, until).filter((p) => p.recurring.kind === 'depense' && p.recurring.currency === currency)
      .map((p) => ({ key: p.recurring.id + '|' + p.date, title: p.recurring.title, date: p.date, amount: p.amount, categoryId: p.recurring.categoryId })),
  ].sort((a, b) => a.date.localeCompare(b.date))
}

export interface Reserve {
  /** À retirer en plus des enveloppes : factures sans enveloppe, et part des factures qui dépasse la leur. */
  extra: number
  /** Le doute : montant de plus à retirer si l'enveloppe prévoyait autre chose que ces factures. */
  doubt: number
  /** Dû rattaché à chaque enveloppe. */
  byLine: Map<string, number>
  /** Charges qu'aucune enveloppe ne prévoit. */
  outside: Due[]
}
/**
 * Rapproche les dépenses dues et les enveloppes. Une facture couverte par son enveloppe n'est pas retirée deux fois :
 * pour chaque poste, on réserve le plus élevé entre le reste de l'enveloppe et ce qui est dû.
 */
export function reserve(doc: Doc, list: Due[], lines: { categoryId: string; left: number }[], month: Month): Reserve {
  const own = new Set(lines.map((l) => l.categoryId)), parent = new Map(doc.categories.map((c) => [c.id, c.parentId]))
  const lineOf = (id: string) => { const p = parent.get(id); return own.has(id) ? id : p && own.has(p) ? p : null }
  const byLine = new Map<string, number>(), older = new Map<string, number>(), outside: Due[] = []
  for (const d of list) {
    const id = lineOf(d.categoryId)
    if (!id) { outside.push(d); continue }
    byLine.set(id, (byLine.get(id) ?? 0) + d.amount)
    if (d.date < month + '-01') older.set(id, (older.get(id) ?? 0) + d.amount)
  }
  let extra = sum(outside.map((d) => d.amount)), doubt = 0
  for (const l of lines) {
    const due = byLine.get(l.categoryId) ?? 0, open = Math.max(0, l.left)
    extra += Math.max(0, due - open)
    doubt += due > open ? open : Math.min(open, older.get(l.categoryId) ?? 0)
  }
  return { extra, doubt, byLine, outside }
}
