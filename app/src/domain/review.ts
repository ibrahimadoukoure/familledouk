/** Comparaisons entre périodes : deux mois, moyenne des trois mois précédents, trimestre et année. Mêmes chiffres que « Mon mois ». */
import { addMonths, monthOf, type ISODate, type Month } from './dates'
import { flows, live } from './engine'
import { beyondPlan, quickView } from './quick'
import { savingsMonth } from './withdrawals'
import type { Doc } from './types'

export interface Period { months: Month[]; received: number; spent: number; planned: number; unplanned: number; over: number; saved: number; withdrawn: number; cats: Map<string, number> }
export const hasData = (doc: Doc, m: Month) => { const c = doc.settings.displayCurrency; return flows(doc).some((f) => f.month === m && f.currency === c) || live(doc.budgets).some((b) => b.month === m && b.currency === c) }
/** Somme des mois donnés. */
export function period(doc: Doc, months: Month[], today: ISODate): Period {
  const out: Period = { months, received: 0, spent: 0, planned: 0, unplanned: 0, over: 0, saved: 0, withdrawn: 0, cats: new Map() }
  for (const m of months) {
    const v = quickView(doc, m, today), b = beyondPlan(doc, v), s = savingsMonth(doc, m, today)
    out.received += v.received; out.spent += v.spent; out.planned += v.planned; out.unplanned += b.extra; out.over += b.excess; out.saved += s.net; out.withdrawn += s.withdrawn
    for (const [id, n] of [...v.lines.map((l) => [l.categoryId, l.paid] as const), ...v.outside.map((o) => [o.categoryId, o.actual] as const)]) if (n) out.cats.set(id, (out.cats.get(id) ?? 0) + n)
  }
  return out
}
/** Moyenne mensuelle, arrondie. */
export function average(p: Period): Period {
  const n = p.months.length || 1, r = (x: number) => Math.round(x / n)
  return { ...p, received: r(p.received), spent: r(p.spent), planned: r(p.planned), unplanned: r(p.unplanned), over: r(p.over), saved: r(p.saved), withdrawn: r(p.withdrawn), cats: new Map([...p.cats].map(([k, v]) => [k, r(v)])) }
}
/** Trois mois précédents qui ont des données. */
export const lastThree = (doc: Doc, month: Month) => [1, 2, 3].map((n) => addMonths(month, -n)).filter((m) => hasData(doc, m)).reverse()

export interface Compare { label: string; a: Period; b: Period; cats: { categoryId: string; name: string; a: number; b: number; gap: number }[] }
export function compare(doc: Doc, a: Period, b: Period, label: string): Compare {
  const cats = [...new Set([...a.cats.keys(), ...b.cats.keys()])].map((id) => { const x = a.cats.get(id) ?? 0, y = b.cats.get(id) ?? 0; return { categoryId: id, name: doc.categories.find((c) => c.id === id)?.name ?? '', a: x, b: y, gap: x - y } })
  return { label, a, b, cats: cats.sort((x, y) => Math.abs(y.gap) - Math.abs(x.gap)) }
}
/** Mois d'un trimestre ou d'une année, sans ceux qui n'ont pas commencé ni ceux d'avant les premières données. */
export function monthsOf(doc: Doc, month: Month, span: 'trimestre' | 'année', today: ISODate): Month[] {
  const y = month.slice(0, 4), first = span === 'année' ? y + '-01' : addMonths(y + '-01', Math.floor((Number(month.slice(5)) - 1) / 3) * 3)
  return Array.from({ length: span === 'année' ? 12 : 3 }, (_, i) => addMonths(first, i)).filter((m) => m <= monthOf(today) && hasData(doc, m))
}
