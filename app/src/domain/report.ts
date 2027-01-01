/**
 * Rapport financier d'un mois. Il se calcule toujours depuis les données enregistrées.
 * La clôture en garde les chiffres : si une correction les change plus tard, l'écart est signalé, rien n'est réécrit.
 */
import { format, sum, type Currency } from './money'
import { addMonths, monthOf, showDate, type ISODate, type Month } from './dates'
import { save, type Clock } from './commands'
import { closureOf, findBudget } from './budget'
import { checkView, type CheckView } from './checks'
import { dues, type Due } from './commitments'
import { live } from './engine'
import { insights } from './insights'
import { budgetChanges, budgetLines, pilot, type BudgetLineView, type ChangeView, type Pilot } from './pilot'
import { average, hasData, lastThree, period, type Period } from './review'
import { savingsMonth } from './withdrawals'
import type { ClosedReport, Doc, Entry, MonthLog } from './types'

export interface Report {
  month: Month; currency: Currency; p: Pilot
  lines: BudgetLineView[]; outside: { categoryId: string; name: string; actual: number }[]
  expenses: { entry: Entry; date: ISODate; amount: number }[]
  changes: ChangeView[]; unsettled: Due[]; checks: CheckView
  previous: Period | null; mean: Period | null
  watch: string[]; log: MonthLog[]
  closed: boolean; frozen: ClosedReport | null
  /** Chiffres qui ont changé depuis la clôture. */
  drift: { name: string; was: number; is: number }[]
}
export const reportId = (m: Month) => 'bilan-' + m
const FIGURES: Record<string, string> = { cashStart: 'Argent disponible au début', incomePlanned: 'Revenus prévus', received: 'Revenus reçus', initial: 'Budget initial', revised: 'Budget révisé', spent: 'Dépenses réelles', unplanned: 'Dépenses non prévues', over: 'Dépassements', commitments: 'Engagements non réglés',
  savingStart: 'Épargne au début', deposits: 'Versements à l’épargne', withdrawn: 'Retraits d’épargne', savingEnd: 'Épargne à la fin', unusedEnd: 'Non utilisé, mis à part', toRebuild: 'À reconstituer', gap: 'Écart non expliqué', cashEnd: 'Argent disponible à la fin' }
export const figureName = (k: string) => FIGURES[k] ?? k
const figures = (p: Pilot, c: CheckView): Record<string, number> => ({ cashStart: p.cashStart, incomePlanned: p.incomePlanned, received: p.received, initial: p.initial, revised: p.revised, spent: p.spent, unplanned: p.unplanned, over: p.over, commitments: p.commitments,
  savingStart: p.savings.opening, deposits: p.savings.deposits, withdrawn: p.savings.withdrawn, savingEnd: p.savings.closing, toRebuild: p.savings.toRebuild, unusedEnd: p.unused, gap: c.unexplained, cashEnd: p.cash })

export function monthReport(doc: Doc, month: Month, today: ISODate): Report {
  const p = pilot(doc, month, today), currency = p.currency, f = (n: number) => format(n, currency), name = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? '', checks = checkView(doc, month, today), b = findBudget(doc, month, currency), before = addMonths(month, -1), three = lastThree(doc, month)
  const expenses = live(doc.entries).filter((e) => e.kind === 'depense' && e.currency === currency).flatMap((entry) => [...entry.payments.map((x) => ({ entry, date: x.date, amount: x.amount })), ...(entry.refunds ?? []).map((x) => ({ entry, date: x.date, amount: -x.amount }))].filter((x) => (entry.budgetMonth || monthOf(x.date)) === month)).sort((x, y) => x.date.localeCompare(y.date))
  const unsettled = dues(doc, month, today, currency), lines = budgetLines(doc, p.v)
  const watch: string[] = []
  if (unsettled.length) watch.push(`${unsettled.length} engagement${unsettled.length > 1 ? 's' : ''} non réglé${unsettled.length > 1 ? 's' : ''}, pour ${f(sum(unsettled.map((d) => d.amount)))}.`)
  for (const l of lines.filter((x) => x.gap > 0 && x.revised > 0).sort((x, y) => y.gap - x.gap).slice(0, 3)) watch.push(`${l.name} : revoir le montant prévu ou la dépense, ${f(l.gap)} de dépassement.`)
  if (p.savings.toRebuild) { const next = p.savings.list.concat().filter((w) => w.toRebuild && w.rebuildBy).map((w) => w.rebuildBy!).sort()[0]; watch.push(`${f(p.savings.toRebuild)} à reconstituer dans l’épargne${next ? `, d’ici le ${showDate(next)}` : ''}.`) }
  if (p.savings.goal && p.savings.left) watch.push(`Objectif d’épargne manqué de ${f(p.savings.left)}.`)
  if (checks.unexplained) watch.push(`${f(checks.unexplained)} d’écart non expliqué entre les comptes et leurs soldes réels.`)
  else if (checks.rows.some((r) => !r.check)) watch.push(`Soldes réels non relevés : ${checks.rows.filter((r) => !r.check).map((r) => r.account.name).join(', ')}.`)
  for (const i of insights(doc, p, today)) if (i.id.startsWith('up') || i.id === 'reasons') watch.push(i.text)
  // Un rapport gardé avant la 8.1 comptait l'argent non utilisé dans l'épargne : il se compare au même calcul.
  const frozen = live(doc.reports).find((r) => r.id === reportId(month) && r.currency === currency) ?? null, now = figures(frozen && !('unusedEnd' in frozen.figures) ? { ...p, savings: savingsMonth(doc, month, today, true) } : p, checks), closed = currency === 'XOF' && !!closureOf(doc, month)
  return { month, currency, p, lines, outside: p.v.outside.map((o) => ({ ...o, name: name(o.categoryId) })), expenses, changes: b ? budgetChanges(b) : [], unsettled, checks, previous: hasData(doc, before) ? period(doc, [before], today) : null, mean: three.length >= 2 ? average(period(doc, three, today)) : null, watch, log: b?.log ?? [], closed, frozen,
    drift: frozen ? Object.entries(now).filter(([k, n]) => k in frozen.figures && frozen.figures[k] !== n).map(([k, n]) => ({ name: figureName(k), was: frozen.figures[k]!, is: n })) : [] }
}

/** Garde les chiffres du mois au moment de sa clôture. Une nouvelle clôture les remplace, l'historique de la fiche garde les précédents. */
export function keepReport(doc: Doc, month: Month, clock: Clock): Doc {
  const seen = doc.settings.displayCurrency === 'XOF' ? doc : { ...doc, settings: { ...doc.settings, displayCurrency: 'XOF' as const } }
  const r = monthReport(seen, month, clock.today), old = doc.reports.find((x) => x.id === reportId(month))
  return save(doc, 'reports', { ...(old ?? {}), id: reportId(month), month, currency: r.currency, closedAt: clock.now, figures: figures(r.p, r.checks), rows: r.lines.map((l) => ({ categoryId: l.categoryId, name: l.name, initial: l.initial, revised: l.revised, actual: l.actual })), watch: r.watch }, clock)
}
/** Mois qui ont un rapport à lire, du plus récent au plus ancien. */
export const reportMonths = (doc: Doc, today: ISODate): Month[] => [...new Set([...live(doc.budgets).filter((b) => b.currency === doc.settings.displayCurrency).map((b) => b.month), ...live(doc.entries).flatMap((e) => e.payments.map((x) => monthOf(x.date)))])].filter((m) => m <= monthOf(today)).sort().reverse()
