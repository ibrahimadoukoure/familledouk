import { convert, sum, type Currency } from './money'
import { addDays, addMonths, lastDay, monthOf, type ISODate, type Month } from './dates'
import { LIQUID } from './defaults'
import { findBudget } from './budget'
import { consolidate, dueOf, flows, live, movements, rateAt, remaining, savingFlows } from './engine'
import { debtDues } from './debts'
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
    for (const p of pending(doc, '1950-01-01', end)) add(at(p.date), p.recurring.currency, p.recurring.kind === 'revenu' ? p.amount : -p.amount)
    for (const x of debtDues(doc, end)) add(at(x.date), x.debt.currency, -x.amount)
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

export interface MonthFlow { month: Month; received: number; spent: number; saved: number; missing: boolean }
export const lastMonths = (end: Month, n: number) => Array.from({ length: n }, (_, i) => addMonths(end, i - n + 1))
/** Encaissé, dépensé et mis de côté, mois par mois, dans la devise d'affichage. `missing` : une part n'a pas de taux et n'est pas comptée. */
export function monthFlows(doc: Doc, months: Month[], today: ISODate): MonthFlow[] {
  const all = flows(doc), put = savingFlows(doc)
  return months.map((month) => {
    const f = all.filter((x) => monthOf(x.date) === month), of = (kind: string) => consolidate(doc, f.filter((x) => x.kind === kind), today)
    const received = of('revenu'), spent = of('depense'), saved = consolidate(doc, put.filter((x) => monthOf(x.date!) === month), today)
    return { month, received: received.total, spent: spent.total, saved: saved.total, missing: [received, spent, saved].some((x) => x.missing.length > 0) }
  })
}

export interface CategoryMonth { month: Month; spent: number; budget: number | null }
/** Dépenses d'une catégorie principale, sous-catégories comprises, avec l'enveloppe du mois dans la devise d'affichage. */
export function categoryMonths(doc: Doc, categoryId: string, months: Month[], today: ISODate): CategoryMonth[] {
  const ids = new Set(doc.categories.filter((c) => c.id === categoryId || c.parentId === categoryId).map((c) => c.id))
  const all = flows(doc).filter((f) => f.kind === 'depense' && ids.has(f.categoryId))
  return months.map((month) => {
    const lines = findBudget(doc, month, doc.settings.displayCurrency)?.lines.filter((l) => ids.has(l.categoryId)) ?? []
    return { month, spent: consolidate(doc, all.filter((f) => monthOf(f.date) === month), today).total, budget: lines.length ? sum(lines.map((l) => l.revised)) : null }
  })
}

export interface PaceDay { date: ISODate; spent: number | null; before: number | null }
/** Dépenses cumulées jour par jour, face au mois précédent et à l'enveloppe totale. Rien n'est tracé après aujourd'hui. */
export function pace(doc: Doc, month: Month, today: ISODate): { days: PaceDay[]; budget: number | null } {
  const previous = addMonths(month, -1), out = flows(doc).filter((f) => f.kind === 'depense' && (monthOf(f.date) === month || monthOf(f.date) === previous)), end = lastDay(month), size = Number(lastDay(previous).slice(8))
  const upTo = (m: Month, day: ISODate) => consolidate(doc, out.filter((f) => monthOf(f.date) === m && f.date <= day), today).total
  const used = out.some((f) => monthOf(f.date) === previous), days: PaceDay[] = []
  for (let d = month + '-01'; d <= end; d = addDays(d, 1)) {
    const n = Number(d.slice(8))
    days.push({ date: d, spent: d <= today ? upTo(month, d) : null, before: used ? upTo(previous, `${previous}-${String(Math.min(n, size)).padStart(2, '0')}`) : null })
  }
  const b = findBudget(doc, month, doc.settings.displayCurrency)
  return { days, budget: b ? sum(b.lines.map((l) => l.revised)) : null }
}
