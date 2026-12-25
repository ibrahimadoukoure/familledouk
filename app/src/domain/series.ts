import { convert, type Currency } from './money'
import { addDays, addMonths, lastDay, monthOf, type ISODate, type Month } from './dates'
import { LIQUID } from './defaults'
import { dueOf, live, movements, rateAt, remaining } from './engine'
import { pending } from './recurring'
import type { Doc } from './types'

export interface Point { date: ISODate; value: number; forecast: boolean }
/**
 * Trésorerie jour par jour. Jusqu'à aujourd'hui : soldes réels. Ensuite : factures, revenus attendus et
 * échéances prévues à leur date ; les retards sont placés au premier jour à venir. Le dernier point du mois
 * courant égale la « fin de mois estimée ». Une devise sans taux est exclue et renvoyée dans `missing`.
 */
export function treasurySeries(doc: Doc, month: Month, today: ISODate): { points: Point[]; missing: Currency[] } {
  const to = doc.settings.displayCurrency, start = month + '-01', end = lastDay(month)
  const rate = rateAt(doc.rates, today)?.xofPerCad
  const accounts = live(doc.accounts).filter((a) => LIQUID.includes(a.type))
  const daily = new Map<ISODate, Record<Currency, number>>()
  const opening: Record<Currency, number> = { XOF: 0, CAD: 0 }
  const add = (d: ISODate, c: Currency, n: number) => {
    if (d < start) { opening[c] += n; return }
    const x = daily.get(d) ?? { XOF: 0, CAD: 0 }
    x[c] += n
    daily.set(d, x)
  }
  for (const a of accounts) {
    add(a.openingDate, a.currency, a.opening)
    for (const m of movements(doc, a.id)) add(m.date, a.currency, m.amount)
  }
  if (month === monthOf(today) && today < end) {
    const next = addDays(today, 1), at = (d: ISODate) => (d < next ? next : d)
    for (const e of live(doc.entries)) if (remaining(e) > 0 && dueOf(e) <= end) add(at(dueOf(e)), e.currency, e.kind === 'revenu' ? remaining(e) : -remaining(e))
    for (const p of pending(doc, '1950-01-01', end)) add(at(p.date), p.recurring.currency, p.recurring.kind === 'revenu' ? p.recurring.amount : -p.recurring.amount)
  }
  const used = (['XOF', 'CAD'] as Currency[]).filter((c) => accounts.some((a) => a.currency === c))
  const missing = used.filter((c) => c !== to && !rate)
  const run = { ...opening }, points: Point[] = []
  const last = month === monthOf(today) ? end : end < today ? end : today
  for (let d = start; d <= last; d = addDays(d, 1)) {
    const x = daily.get(d)
    if (x) { run.XOF += x.XOF; run.CAD += x.CAD }
    const other: Currency = to === 'XOF' ? 'CAD' : 'XOF'
    points.push({ date: d, value: run[to] + (rate ? convert(run[other], other, to, rate) : 0), forecast: d > today })
  }
  return { points, missing }
}

export interface Scenario { name: string; monthly: number; months: number; end: Month }
/** Dates d'atteinte pour un versement mensuel. Hypothèses fixes : 70 %, 100 % et 120 % du versement, sans rendement. */
export function scenarios(left: number, monthly: number, from: Month): Scenario[] {
  return ([['Défavorable', 70], ['Réaliste', 100], ['Optimiste', 120]] as const).flatMap(([name, percent]) => {
    const amount = Math.floor((monthly * percent) / 100)
    if (amount <= 0) return []
    const months = Math.ceil(left / amount)
    return months > 600 ? [] : [{ name, monthly: amount, months, end: addMonths(from, months) }]
  })
}
