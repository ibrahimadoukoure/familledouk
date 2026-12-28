/** Montant prévu d'un poste, changé depuis « Mon mois » : ce mois et les suivants, enveloppe et charge récurrente ensemble. */
import { InvalidError, save, type Clock } from './commands'
import { lastDay, monthOf, type ISODate, type Month } from './dates'
import { dueOf, live } from './engine'
import { applyList, type ListRow } from './pastelist'
import type { QuickLine } from './quick'
import type { Doc } from './types'

/** Ce qui compose le prévu du poste : l'enveloppe, et ses charges récurrentes quand elles ne s'y confondent pas. */
export function planOf(doc: Doc, line: QuickLine, today: ISODate): ListRow[] {
  const currency = doc.settings.displayCurrency
  const bills = live(doc.recurring).filter((r) => r.kind === 'depense' && r.categoryId === line.categoryId && r.currency === currency && !r.archived && (!r.end || r.end >= today))
  const own: ListRow = { key: 'p-' + line.categoryId, kind: 'poste', said: '', name: line.name, amount: line.planned, current: line.planned, categoryId: line.categoryId }
  if (bills.length === 1 && bills[0]!.amount === line.planned) return [own]
  return [...bills.map((r): ListRow => ({ key: 'c-' + r.id, kind: 'charge', said: '', name: r.title, amount: r.amount, current: r.amount, categoryId: r.categoryId, recurringId: r.id })), own]
}

/** Enregistre les montants changés. Une facture du mois encore entièrement due suit le nouveau montant de sa charge ; un paiement n'est jamais touché. */
export function changePlan(doc: Doc, rows: ListRow[], month: Month, clock: Clock): Doc {
  const changed = rows.filter((r) => r.amount !== r.current), currency = doc.settings.displayCurrency
  if (!changed.length) return doc
  if (month < monthOf(clock.today)) throw new InvalidError({ _: 'Le budget d’un mois passé est figé.' })
  if (changed.some((r) => !Number.isSafeInteger(r.amount) || r.amount <= 0)) throw new InvalidError({ _: 'Indiquez un montant supérieur à zéro.' })
  let next = applyList(doc, changed, { month, currency, date: month + '-01', accountId: '' }, clock)
  for (const e of live(next.entries)) {
    const was = doc.recurring.find((r) => r.id === e.recurringId)?.amount, now = next.recurring.find((r) => r.id === e.recurringId)?.amount
    if (was && now && was !== now && e.amount === was && !e.payments.length && dueOf(e) >= month + '-01' && dueOf(e) <= lastDay(month)) next = save(next, 'entries', { ...e, amount: now }, clock)
  }
  return next
}
