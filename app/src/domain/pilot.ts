/**
 * Pilotage du mois : l'argent réel, le budget, l'épargne et ce qui reste à payer, calculés une seule fois pour tous les écrans.
 * Un revenu attendu n'est jamais compté comme disponible, un objectif d'épargne jamais comme constitué. Tout est dans la devise affichée.
 */
import { sum, type Currency } from './money'
import { addDays, daysBetween, lastDay, monthOf, type ISODate, type Month } from './dates'
import { LIQUID } from './defaults'
import { dues } from './commitments'
import { debtDues } from './debts'
import { balance, live } from './engine'
import { InvalidError, save, type Clock } from './commands'
import { adoptBudget, beyondPlan, openLeft, quickView, tickRecap, type QuickView } from './quick'
import { findBudget } from './budget'
import { unusedHeld } from './savings'
import { savingsMonth, type SavingsMonth } from './withdrawals'
import type { Budget, Doc } from './types'

export interface Pilot {
  month: Month; currency: Currency; phase: 'passé' | 'en cours' | 'à venir'
  v: QuickView; ticks: ReturnType<typeof tickRecap>; savings: SavingsMonth
  /** Argent des comptes courants et espèces : au premier jour, puis aujourd'hui ou au dernier jour du mois. */
  cashStart: number; cash: number
  /** Argent non utilisé mis à part, aux mêmes dates. Il n'est ni dans les comptes courants ni dans l'épargne. */
  unusedStart: number; unused: number
  incomePlanned: number; received: number; awaited: number
  initial: number; revised: number; spent: number; unplanned: number; over: number
  /** Dépenses faites dans le budget, puis toutes dépenses : rapportées au budget révisé. */
  rate: number | null
  /** Ce que l'argent des comptes doit encore couvrir : postes non réglés, factures hors postes, dettes et tontines du mois. */
  commitments: number; planLeft: number; billsLeft: number; debtsLeft: number
  /** Charges fixes, factures et dettes, sans les enveloppes libres. */
  musts: number
  /** Argent réel moins engagements. Négatif : il manque de l'argent déjà reçu pour tout couvrir. */
  free: number
  /** Estimation : argent réel + revenus attendus − engagements. */
  end: number | null
  days: number; daily: number | null
  /** Épargne encore à verser pour tenir l'objectif du mois. */
  savingLeft: number
}
export const liquidAt = (doc: Doc, currency: Currency, day: ISODate) => sum(live(doc.accounts).filter((a) => a.currency === currency && LIQUID.includes(a.type)).map((a) => balance(doc, a, day)))

export function pilot(doc: Doc, month: Month, today: ISODate): Pilot {
  const now = monthOf(today), phase = month < now ? 'passé' : month > now ? 'à venir' : 'en cours', v = quickView(doc, month, today), currency = v.currency, end = lastDay(month)
  const budget = findBudget(doc, month, currency), ticks = tickRecap(v), savings = savingsMonth(doc, month, today), released = new Set(v.closed)
  const cash = liquidAt(doc, currency, phase === 'passé' ? end : today), planLeft = phase === 'passé' ? 0 : ticks.left
  const own = dues(doc, month, today, currency), billsLeft = phase === 'passé' ? sum(own.map((d) => d.amount)) : v.reserved + sum(v.lines.filter((l) => released.has(l.categoryId)).map((l) => l.due ?? 0))
  const debtsLeft = phase === 'passé' ? 0 : sum(debtDues(doc, end).filter((d) => d.debt.currency === currency && (phase === 'en cours' || d.date >= month + '-01')).map((d) => d.amount))
  const commitments = planLeft + billsLeft + debtsLeft, musts = phase === 'passé' ? commitments : sum(v.lines.map((l) => (released.has(l.categoryId) ? 0 : l.fixed ? openLeft(l) : Math.min(l.due ?? 0, openLeft(l))))) + billsLeft + debtsLeft
  const days = phase === 'en cours' ? daysBetween(today, end) + 1 : 0, savingLeft = savings.goal === null || phase === 'passé' ? 0 : savings.left, beyond = beyondPlan(doc, v)
  return { month, currency, phase, v, ticks, savings, cashStart: liquidAt(doc, currency, addDays(month + '-01', -1)), cash, incomePlanned: budget?.income.revised ?? v.income, received: v.received, awaited: v.awaited, unusedStart: unusedHeld(doc, addDays(month + '-01', -1), today).total, unused: unusedHeld(doc, phase === 'passé' ? end : today, today).total,
    initial: budget ? sum(budget.lines.map((l) => l.initial)) : v.planned, revised: v.planned, spent: v.spent, unplanned: beyond.extra, over: beyond.excess, rate: v.planned > 0 ? Math.round((v.spent * 1000) / v.planned) / 10 : null,
    commitments, planLeft, billsLeft, debtsLeft, musts, free: cash - commitments, end: phase === 'en cours' ? cash + v.awaited - commitments : null,
    days, daily: days ? Math.max(0, Math.floor((cash - musts - savingLeft) / days)) : null, savingLeft }
}

/* ---------- Lignes du budget ---------- */
export type Light = 'vert' | 'orange' | 'rouge' | 'neutre'
export interface BudgetLineView {
  categoryId: string; name: string; initial: number; revised: number; actual: number
  /** Réel moins révisé : positif, c'est un dépassement. */
  gap: number; gapRate: number | null
  left: number; rate: number | null; light: Light; text: string
  /** Dépassement de l'initial qu'une révision en cours de mois a absorbé : il reste signalé. */
  hidden: number
}
/** Chaque poste avec son initial, son révisé et son réel. La couleur est toujours doublée d'un texte. */
export function budgetLines(doc: Doc, v: QuickView): BudgetLineView[] {
  const b = findBudget(doc, v.month, v.currency), first = new Map(b?.lines.map((l) => [l.categoryId, l.initial]))
  return v.lines.map((l) => {
    const initial = first.get(l.categoryId) ?? l.planned, gap = l.paid - l.planned, rate = l.planned > 0 ? Math.round((l.paid * 100) / l.planned) : null, hidden = b && initial > 0 && l.paid > initial && gap <= 0 ? l.paid - initial : 0, left = openLeft(l)
    const [light, text]: [Light, string] = gap > 0 ? ['rouge', l.planned > 0 ? 'Dépassé' : 'Non budgété'] : l.unused ? ['neutre', 'Non utilisée'] : l.settled ? ['vert', 'Terminé, économie'] : l.planned > 0 && !left ? ['vert', 'Réglé'] : !l.paid ? ['neutre', 'À payer'] : rate! >= 85 ? ['orange', 'Presque atteint'] : ['vert', 'En cours']
    return { categoryId: l.categoryId, name: l.name, initial, revised: l.planned, actual: l.paid, gap, gapRate: l.planned > 0 ? Math.round((gap * 100) / l.planned) : null, left, rate, light, text, hidden }
  })
}

export interface ChangeView { id: string; at: string; categoryId: string; from: number; to: number; reason: string; by?: string }
/** Changements de montants prévus, du plus récent au plus ancien. Ceux d'avant la 8.0 sont relus dans l'historique de la fiche, sans motif. */
export function budgetChanges(b: Budget): ChangeView[] {
  const noted = b.changes ?? [], out: ChangeView[] = [...noted], seen = new Set(noted.map((c) => c.at + '|' + c.categoryId))
  const steps = b.history.filter((h) => h.before && ('lines' in h.before || 'income' in h.before))
  let lines = b.lines, income = b.income
  for (const h of [...steps].reverse()) {
    const before = h.before!, old = (Array.isArray(before.lines) ? before.lines : lines) as Budget['lines'], oldIncome = (before.income ?? income) as Budget['income']
    if (h.action === 'modification') {
      const was = new Map(old.map((l) => [l.categoryId, l.revised])), now = new Map(lines.map((l) => [l.categoryId, l.revised]))
      const add = (categoryId: string, from: number, to: number) => { if (from !== to && !seen.has(h.at + '|' + categoryId)) out.push({ id: h.at + categoryId, at: h.at, categoryId, from, to, reason: '', ...(h.by ? { by: h.by } : {}) }) }
      for (const id of new Set([...was.keys(), ...now.keys()])) add(id, was.get(id) ?? 0, now.get(id) ?? 0)
      add('revenus', oldIncome.revised, income.revised)
    }
    lines = old; income = oldIncome
  }
  // Un mois préparé à l'avance n'a pas encore de changement à justifier.
  return out.filter((c) => c.at.slice(0, 7) >= b.month).sort((x, y) => y.at.localeCompare(x.at))
}
/** Ajoute ou corrige le motif de changements déjà enregistrés. */
export function explainChange(doc: Doc, budgetId: string, ids: string[], reason: string, clock: Clock): Doc {
  const b = live(doc.budgets).find((x) => x.id === budgetId)
  return b?.changes ? save(doc, 'budgets', { ...b, changes: b.changes.map((c) => (ids.includes(c.id) ? { ...c, reason: reason.trim() } : c)) }, clock) : doc
}
/** Observation libre sur un poste, pour ce mois. */
export function noteLine(doc: Doc, month: Month, categoryId: string, text: string, clock: Clock): Doc {
  const c = doc.settings.displayCurrency, next = adoptBudget(doc, month, c, clock), b = findBudget(next, month, c)
  if (!b) throw new InvalidError({ _: 'Ce mois n’a pas de budget.' })
  return save(next, 'budgets', { ...b, lineNotes: { ...b.lineNotes, [categoryId]: text.trim() } }, clock)
}
