import { sum, type Currency } from './money'
import { addMonths, lastDay, monthOf, type Month } from './dates'
import { flows, live } from './engine'
import { plannedSum } from './recurring'
import type { Budget, Doc } from './types'

/** Un budget par mois et par devise. Il ne suit que les dépenses de sa devise : aucun taux n'altère un budget passé. */
export const findBudget = (doc: Doc, month: Month, currency: Currency): Budget | undefined =>
  live(doc.budgets).find((b) => b.month === month && b.currency === currency)

/** Clôture d'un mois en FCFA : un virement vers la Cagnotte, ou une marque sur le budget quand rien n'y est versé. */
export function closureOf(doc: Doc, month: Month): { received: number; released: string[] } | undefined {
  const t = live(doc.transfers).find((x) => x.id === 'cloture-' + month)
  if (t) return { received: t.received, released: t.released ?? [] }
  const b = findBudget(doc, month, 'XOF')
  return b?.closed && { received: 0, released: b.closed.released }
}

export interface BudgetRow { categoryId: string; initial: number; revised: number; actual: number; left: number }
export interface BudgetView { rows: BudgetRow[]; outside: { categoryId: string; actual: number }[]; initial: number; revised: number; actual: number; left: number }

/** Une dépense de sous-catégorie s'impute à sa propre ligne, sinon à celle de sa catégorie mère, sinon « hors budget ». */
export function budgetView(doc: Doc, budget: Budget): BudgetView {
  const lines = new Map(budget.lines.map((l) => [l.categoryId, 0]))
  const outside = new Map<string, number>()
  for (const f of flows(doc)) {
    if (f.kind !== 'depense' || f.currency !== budget.currency || monthOf(f.date) !== budget.month) continue
    const parent = doc.categories.find((c) => c.id === f.categoryId)?.parentId
    const key = lines.has(f.categoryId) ? f.categoryId : parent && lines.has(parent) ? parent : null
    if (key) lines.set(key, lines.get(key)! + f.amount)
    else outside.set(f.categoryId, (outside.get(f.categoryId) ?? 0) + f.amount)
  }
  const rows = budget.lines.map((l) => ({ ...l, actual: lines.get(l.categoryId)!, left: l.revised - lines.get(l.categoryId)! }))
  const out = [...outside].map(([categoryId, actual]) => ({ categoryId, actual }))
  const revised = sum(rows.map((r) => r.revised)), actual = sum([...rows, ...out].map((r) => r.actual))
  return { rows, outside: out, initial: sum(rows.map((r) => r.initial)), revised, actual, left: revised - actual }
}

/**
 * Proposition pour un nouveau mois : dernière enveloppe révisée de la même devise. Une charge récurrente nouvelle,
 * modifiée depuis ou plus lourde ce mois-ci relève son enveloppe ; sinon, le choix de l'utilisateur est gardé. Rien n'est enregistré sans validation.
 */
export function proposeBudget(doc: Doc, month: Month, currency: Currency, carryOver: boolean) {
  const previous = live(doc.budgets).filter((b) => b.currency === currency && b.month < month).sort((a, b) => b.month.localeCompare(a.month))[0]
  const plan = new Map<string, number>()
  const due = (m: Month, id: string) => sum(doc.recurring.filter((r) => r.categoryId === id && !r.deletedAt && !r.archived && r.currency === currency).map((r) => plannedSum(r, m + '-01', lastDay(m))))
  let income = 0
  for (const r of doc.recurring) {
    if (r.deletedAt || r.archived || r.currency !== currency) continue
    const total = plannedSum(r, month + '-01', lastDay(month))
    if (r.kind === 'revenu') income += total
    else if (total) plan.set(r.categoryId, (plan.get(r.categoryId) ?? 0) + total)
  }
  const amounts = new Map<string, number>()
  const left = previous && carryOver && previous.month === addMonths(month, -1) ? budgetView(doc, previous).rows : []
  // Un reste déjà mis dans la Cagnotte à la clôture n'est pas reporté une seconde fois.
  const closed = new Set(currency === 'XOF' && previous ? closureOf(doc, previous.month)?.released : [])
  for (const l of previous?.lines ?? [])
    amounts.set(l.categoryId, l.revised + Math.max(0, (closed.has(l.categoryId) ? 0 : left.find((r) => r.categoryId === l.categoryId)?.left ?? 0)))
  for (const [id, total] of plan) {
    // Une enveloppe baissée ou retirée le reste, sauf charge modifiée depuis ou plus lourde ce mois-ci.
    const since = !previous || total > due(previous.month, id) || doc.recurring.some((r) => r.categoryId === id && !r.deletedAt && !r.archived && r.currency === currency && (r.createdAt >= previous.updatedAt || r.history.some((h) => h.at >= previous.updatedAt && !!h.before && 'amount' in h.before)))
    if (since) amounts.set(id, Math.max(total, amounts.get(id) ?? 0))
  }
  return {
    income: income || previous?.income.revised || 0,
    lines: [...amounts].filter(([id]) => doc.categories.some((c) => c.id === id && !c.archived && !c.deletedAt)).map(([categoryId, amount]) => ({ categoryId, amount })),
  }
}

/** Applique une saisie. À la création, initial = révisé ; ensuite l'initial ne bouge plus (0 pour une ligne ajoutée). */
export function reviseBudget(existing: Budget | undefined, month: Month, currency: Currency, income: number, lines: { categoryId: string; amount: number }[]) {
  const kept = (existing?.lines ?? []).filter((l) => l.initial && !lines.some((x) => x.categoryId === l.categoryId)).map((l) => ({ ...l, revised: 0 }))
  return {
    ...(existing ? { id: existing.id } : {}), month, currency,
    ...(existing?.unused ? { unused: existing.unused.filter((id) => lines.some((l) => l.categoryId === id && l.amount > 0)) } : {}),
    ...(existing?.closed ? { closed: existing.closed } : {}),
    income: { initial: existing ? existing.income.initial : income, revised: income },
    lines: [...lines.map((l) => ({
      categoryId: l.categoryId, revised: l.amount,
      initial: existing ? existing.lines.find((x) => x.categoryId === l.categoryId)?.initial ?? 0 : l.amount,
    })), ...kept],
  }
}
