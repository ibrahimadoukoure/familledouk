/**
 * Moteur financier déterministe. Fonctions pures : mêmes données, mêmes résultats.
 * Les définitions affichées à l'utilisateur sont dans DEFINITIONS, à garder en phase avec le code.
 */
import { convert, sum, type Currency, type Money } from './money'
import { addMonths, daysBetween, lastDay, monthOf, monthsBetween, type ISODate, type Month } from './dates'
import { FEES_CATEGORY, isSaving, isUnused, LIQUID, SALARY } from './defaults'
import { debtDues, moveName } from './debts'
import { pending, type Planned } from './recurring'
import type { Account, Doc, Entry, Goal, Payment, Rate } from './types'

export const live = <T extends { deletedAt?: string }>(list: T[]): T[] => list.filter((x) => !x.deletedAt)

/* ---------- Factures ---------- */
export const paidAmount = (e: Entry) => sum(e.payments.map((p) => p.amount))
export const refundedAmount = (e: Entry) => sum((e.refunds ?? []).map((p) => p.amount))
export const remaining = (e: Entry) => e.amount - paidAmount(e)
/** Reste dû à la fin d'un jour donné, quels que soient les paiements suivants. */
export const remainingAt = (e: Entry, day: ISODate) => e.amount - sum(e.payments.filter((p) => p.date <= day).map((p) => p.amount))
export type Status = 'payée' | 'partielle' | 'impayée'
export const statusOf = (e: Entry): Status =>
  remaining(e) <= 0 ? 'payée' : paidAmount(e) > 0 ? 'partielle' : 'impayée'
export const dueOf = (e: Entry): ISODate => e.due ?? e.date
export const isLate = (e: Entry, today: ISODate) => remaining(e) > 0 && dueOf(e) < today

/* ---------- Comptes ---------- */
export interface Movement { date: ISODate; amount: number; label: string; ref: string }

/** Un document n'est jamais modifié sur place : un calcul fait une fois pour lui reste valable. */
const once = <T>(compute: (doc: Doc) => T) => { const known = new WeakMap<Doc, T>(); return (doc: Doc): T => { let v = known.get(doc); if (v === undefined) known.set(doc, v = compute(doc)); return v } }

/** Mouvements d'un compte, dans sa devise, du plus récent au plus ancien. Le solde d'ouverture n'y figure pas. */
export const movements = (doc: Doc, accountId: string): readonly Movement[] => allMovements(doc).get(accountId) ?? []
const allMovements = once((doc) => {
  const all = new Map<string, Movement[]>()
  const put = (id: string, m: Movement) => { const l = all.get(id); if (l) l.push(m); else all.set(id, [m]) }
  for (const e of live(doc.entries)) {
    for (const p of e.payments) put(p.accountId, { date: p.date, amount: e.kind === 'revenu' ? p.accountAmount : -p.accountAmount, label: e.title, ref: e.id })
    for (const p of e.refunds ?? []) put(p.accountId, { date: p.date, amount: p.accountAmount, label: 'Remboursement : ' + e.title, ref: e.id })
  }
  for (const t of live(doc.transfers)) {
    put(t.fromId, { date: t.date, amount: -(t.sent + t.fees), label: 'Virement émis', ref: t.id })
    put(t.toId, { date: t.date, amount: t.received, label: 'Virement reçu', ref: t.id })
  }
  for (const x of live(doc.debts)) for (const p of x.payments) put(p.accountId, { date: p.date, amount: p.way === 'in' ? p.accountAmount : -p.accountAmount, label: moveName(x, p.way), ref: x.id })
  for (const a of live(doc.adjustments)) put(a.accountId, { date: a.date, amount: a.amount, label: 'Ajustement : ' + a.reason, ref: a.id })
  for (const l of all.values()) l.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  return all
})
export function balance(doc: Doc, account: Account, asOf: ISODate): number {
  if (account.openingDate > asOf) return 0
  return account.opening + sum(movements(doc, account.id).filter((m) => m.date <= asOf).map((m) => m.amount))
}

/* ---------- Taux et consolidation ---------- */
export function rateAt(rates: Rate[], date: ISODate): Rate | undefined {
  let list = sorted.get(rates)
  if (!list) sorted.set(rates, list = live(rates).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)))
  return list.find((r) => r.date <= date)
}
const sorted = new WeakMap<Rate[], Rate[]>()
export const isStale = (rate: Rate, today: ISODate, staleDays: number) => daysBetween(rate.date, today) > staleDays

export interface Consolidated { total: number; currency: Currency; missing: Money[]; converted: boolean }
/** `real` : montant réellement passé sur un compte tenu dans une autre devise que l'opération. */
type Dated = Money & { date?: ISODate; real?: Money }
const negate = <T extends Dated>(x: T): T => ({ ...x, amount: -x.amount, ...(x.real ? { real: { ...x.real, amount: -x.real.amount } } : {}) })

/**
 * Additionne des montants dans la devise d'affichage. Sans taux connu, le montant n'est pas additionné :
 * il est renvoyé dans `missing` pour être affiché à part, jamais supposé.
 * Si l'opération a été payée depuis un compte tenu dans la devise d'affichage, son montant réel prime sur tout taux.
 */
export function consolidate(doc: Doc, items: Dated[], today: ISODate): Consolidated {
  const to = doc.settings.displayCurrency
  const groups = new Map<string, { net: number; currency: Currency; rate?: Rate }>()
  let total = 0, converted = false
  for (const i of items) {
    if (!i.amount) continue
    if (i.currency !== to && i.real?.currency === to) { total += i.real.amount; continue }
    const on = doc.settings.valuation === 'historique' && i.date ? i.date : today
    const rate = i.currency === to ? undefined : rateAt(doc.rates, on)
    const key = i.currency + '|' + (rate?.id ?? '')
    const g = groups.get(key) ?? { net: 0, currency: i.currency, rate }
    g.net += i.amount
    groups.set(key, g)
  }
  const missing: Money[] = []
  // Conversion par sous-total de même taux : un seul arrondi par groupe.
  for (const g of groups.values()) {
    if (g.currency === to) total += g.net
    else if (g.rate) { total += convert(g.net, g.currency, to, g.rate.xofPerCad); converted = true }
    else missing.push({ amount: g.net, currency: g.currency })
  }
  return { total, currency: to, missing, converted }
}

/* ---------- Flux ---------- */
export interface Flow extends Money {
  real?: Money
  date: ISODate; kind: 'depense' | 'revenu'; categoryId: string; memberId: string
  nature: 'fixe' | 'variable'; obligatory: boolean; ref: string
  /** Mois dont le budget porte ce flux : celui du paiement, sauf choix contraire sur la fiche. */
  month: Month
}
export const budgetMonthOf = (e: Pick<Entry, 'budgetMonth'>, p: { date: ISODate }): Month => e.budgetMonth || monthOf(p.date)
/** Encaissements et décaissements réels. Un remboursement est une dépense négative, à sa date. Virements, soldes d'ouverture et ajustements en sont exclus ; seuls les frais de virement comptent. */
export const flows = once((doc): Flow[] => {
  const out: Flow[] = [], currencyOf = new Map(doc.accounts.map((a) => [a.id, a.currency]))
  for (const e of live(doc.entries)) {
    const flow = (p: Payment): Flow => { const c = currencyOf.get(p.accountId)!; return { date: p.date, month: budgetMonthOf(e, p), kind: e.kind, amount: p.amount, currency: e.currency, ...(c !== e.currency ? { real: { amount: p.accountAmount, currency: c } } : {}),
      categoryId: e.categoryId, memberId: e.memberId, nature: e.nature, obligatory: e.obligatory, ref: e.id } }
    for (const p of e.payments) out.push(flow(p))
    for (const p of e.refunds ?? []) out.push(negate(flow(p)))
  }
  for (const t of live(doc.transfers)) if (t.fees > 0) {
    const from = doc.accounts.find((a) => a.id === t.fromId)!
    out.push({ date: t.date, month: monthOf(t.date), kind: 'depense', amount: t.fees, currency: from.currency, categoryId: FEES_CATEGORY,
      memberId: from.ownerId, nature: 'variable', obligatory: false, ref: t.id })
  }
  return out
})

/** Versements nets vers l'épargne et les placements, valeur reçue. L'argent non utilisé mis à part n'en est pas un ; le passer ensuite à l'épargne, si. */
export function savingFlows(doc: Doc): Dated[] {
  const liquid = (id: string) => { const a = doc.accounts.find((x) => x.id === id)!; return LIQUID.includes(a.type) || isUnused(a) }
  const cur = (id: string) => doc.accounts.find((a) => a.id === id)!.currency
  return live(doc.transfers).flatMap((t): Dated[] => {
    if (liquid(t.fromId) && !liquid(t.toId)) return [{ amount: t.received, currency: cur(t.toId), date: t.date }]
    if (!liquid(t.fromId) && liquid(t.toId)) return [{ amount: -t.sent, currency: cur(t.fromId), date: t.date }]
    return []
  })
}

/* ---------- Mois ---------- */
export interface MonthView {
  received: Consolidated; expected: Consolidated; spent: Consolidated; unpaid: Consolidated; upcoming: Consolidated
  livingActual: Consolidated; livingForecast: Consolidated; savingCapacity: Consolidated
  saved: Consolidated; savingRate: number | null
  treasury: Consolidated; savings: Consolidated; unused: Consolidated; investments: Consolidated
  projection: Consolidated | null
  /** Mois terminé : reste dû au dernier jour. `unpaid` donne ce qui reste dû aujourd'hui. */
  unpaidAtClose: Consolidated | null
  bills: Entry[]; planned: Planned[]
}

export function monthView(doc: Doc, month: Month, today: ISODate): MonthView {
  const current = monthOf(today)
  const start = month + '-01', end = lastDay(month)
  // Le mois courant reprend aussi les retards des mois précédents ; un autre mois se limite à ses propres échéances.
  const inScope = (d: ISODate) => d <= end && (month === current || d >= start)
  const all = flows(doc).filter((f) => monthOf(f.date) === month)
  const neg = <T extends Dated>(l: T[]) => l.map(negate)
  const cons = (l: Dated[]) => consolidate(doc, l, today)

  const received = all.filter((f) => f.kind === 'revenu'), spent = all.filter((f) => f.kind === 'depense')
  const open = live(doc.entries).filter((e) => remaining(e) > 0 && inScope(dueOf(e)))
  const planned = pending(doc, month === current ? '1950-01-01' : start, end)
  const rest = (e: Entry): Dated & { obligatory: boolean } => ({ amount: remaining(e), currency: e.currency, date: today, obligatory: e.obligatory })
  const plan = (p: Planned): Dated & { obligatory: boolean } => ({ amount: p.amount, currency: p.recurring.currency, date: today, obligatory: p.recurring.obligatory })
  const expected = [...open.filter((e) => e.kind === 'revenu').map(rest), ...planned.filter((p) => p.recurring.kind === 'revenu').map(plan)]
  const unpaid = open.filter((e) => e.kind === 'depense').map(rest)
  const closed = live(doc.entries).filter((e) => e.kind === 'depense' && inScope(dueOf(e)) && remainingAt(e, end) > 0).map((e) => ({ amount: remainingAt(e, end), currency: e.currency, date: end }))
  const upcoming = planned.filter((p) => p.recurring.kind === 'depense').map(plan)
  const must = <T extends { obligatory: boolean }>(l: T[]) => l.filter((x) => x.obligatory)

  const asOf = month === current ? today : end < today ? end : today
  const balances = (of: (a: Account) => boolean) => cons(live(doc.accounts).filter(of)
    .map((a) => ({ amount: balance(doc, a, asOf), currency: a.currency, date: asOf })))
  const treasuryItems: Dated[] = live(doc.accounts).filter((a) => LIQUID.includes(a.type))
    .map((a) => ({ amount: balance(doc, a, asOf), currency: a.currency, date: asOf }))
  const saved = cons(savingFlows(doc).filter((f) => monthOf(f.date!) === month))
  const receivedC = cons(received)

  return {
    received: receivedC, expected: cons(expected), spent: cons(spent), unpaid: cons(unpaid), upcoming: cons(upcoming),
    livingActual: cons([...received, ...neg(must(spent))]),
    livingForecast: cons([...received, ...expected, ...neg(must(spent)), ...neg(must(unpaid)), ...neg(must(upcoming))]),
    savingCapacity: cons([...received, ...expected, ...neg(spent), ...neg(unpaid), ...neg(upcoming)]),
    saved,
    savingRate: receivedC.total > 0 && !receivedC.missing.length && !saved.missing.length
      ? Math.round((saved.total * 1000) / receivedC.total) / 10 : null,
    treasury: cons(treasuryItems), savings: balances(isSaving), unused: balances(isUnused), investments: balances((a) => a.type === 'placement'),
    projection: month === current ? cons([...treasuryItems, ...expected, ...neg(unpaid), ...neg(upcoming), ...neg(debtDues(doc, end).map((x) => ({ amount: x.amount, currency: x.debt.currency, date: today })))]) : null,
    unpaidAtClose: month < current ? cons(closed) : null,
    bills: open, planned,
  }
}

/* ---------- Salaires ---------- */
export { SALARY }
/** Salaire d'une personne sur le mois : reçu, encore attendu, et les fiches ou échéances à encaisser. */
export function salaryView(doc: Doc, v: MonthView, month: Month, memberId: string, today: ISODate) {
  const is = (x: { categoryId: string; memberId: string }) => x.memberId === memberId && (x.categoryId === SALARY || doc.categories.find((c) => c.id === x.categoryId)?.parentId === SALARY)
  const bills = v.bills.filter((b) => b.kind === 'revenu' && is(b)), planned = v.planned.filter((p) => p.recurring.kind === 'revenu' && is(p.recurring))
  return {
    received: consolidate(doc, flows(doc).filter((f) => f.kind === 'revenu' && monthOf(f.date) === month && is(f)), today),
    expected: consolidate(doc, [...bills.map((b) => ({ amount: remaining(b), currency: b.currency })), ...planned.map((p) => ({ amount: p.amount, currency: p.recurring.currency }))], today),
    bills, planned, recurring: live(doc.recurring).find((r) => r.kind === 'revenu' && !r.archived && is(r)),
  }
}

/* ---------- Objectifs ---------- */
export interface GoalView { currency: Currency; saved: number; left: number; percent: number; monthly: number | null }
export function goalView(doc: Doc, g: Goal, today: ISODate): GoalView {
  const account = doc.accounts.find((a) => a.id === g.accountId)!
  const saved = balance(doc, account, today)
  const left = Math.max(0, g.target - saved)
  const months = g.end ? Math.max(1, monthsBetween(monthOf(today), g.end)) : null
  return {
    currency: account.currency, saved, left,
    percent: Math.max(0, Math.min(100, Math.floor((saved * 100) / g.target))),
    monthly: months ? Math.ceil(left / months) : null,
  }
}

/* ---------- Bilans ---------- */
export function yearRows(doc: Doc, year: string, today: ISODate) {
  const all = flows(doc), saving = savingFlows(doc)
  const row = (label: string, match: (d: ISODate) => boolean) => {
    const f = all.filter((x) => match(x.date))
    const inc = f.filter((x) => x.kind === 'revenu'), out = f.filter((x) => x.kind === 'depense')
    return {
      label, received: consolidate(doc, inc, today), spent: consolidate(doc, out, today),
      net: consolidate(doc, [...inc, ...out.map(negate)], today),
      saved: consolidate(doc, saving.filter((x) => match(x.date!)), today),
    }
  }
  return [...Array.from({ length: 12 }, (_, i) => addMonths(year + '-01', i)).map((m) => row(m, (d) => monthOf(d) === m)),
    row(year, (d) => d.startsWith(year))]
}
export function breakdown(doc: Doc, period: string, kind: Flow['kind'], by: 'categoryId' | 'memberId' | 'nature' | 'top', today: ISODate) {
  // « top » : une sous-catégorie est comptée dans sa catégorie principale.
  const parent = new Map(doc.categories.map((c) => [c.id, c.parentId ?? c.id]))
  const groups = new Map<string, Flow[]>()
  for (const f of flows(doc)) {
    if (f.kind !== kind || !f.date.startsWith(period)) continue
    const key = by === 'top' ? parent.get(f.categoryId) ?? f.categoryId : f[by], list = groups.get(key)
    if (list) list.push(f)
    else groups.set(key, [f])
  }
  return [...groups].map(([key, list]) => ({ key, value: consolidate(doc, list, today) })).sort((a, b) => b.value.total - a.value.total)
}

export const DEFINITIONS: Record<string, string> = {
  'Trésorerie': 'Somme des comptes bancaires, espèces et Mobile Money à ce jour : solde d’ouverture + mouvements réels. L’épargne et les placements n’y sont pas.',
  'Revenus encaissés': 'Montants réellement reçus sur un compte pendant le mois. Les virements entre vos comptes et les remboursements ne comptent pas.',
  'Revenus attendus': 'Revenus enregistrés mais non reçus, et revenus récurrents non confirmés. Ils ne sont jamais ajoutés aux soldes.',
  'Dépenses payées': 'Paiements réellement effectués pendant le mois, frais de virement et de change compris, moins les remboursements reçus. Un paiement fait depuis un compte d’une autre devise compte pour le montant réellement débité.',
  'Factures impayées': 'Reste dû sur les factures enregistrées, retards des mois précédents compris pour le mois en cours.',
  'Charges prévues': 'Échéances récurrentes pas encore enregistrées. Ce sont des prévisions, aucun compte n’est débité.',
  'Reste à vivre constaté': 'Revenus encaissés − dépenses obligatoires payées.',
  'Reste à vivre prévu': 'Revenus encaissés et attendus − dépenses obligatoires payées, dues et prévues.',
  'Capacité d’épargne': 'Revenus encaissés et attendus − toutes les dépenses payées, dues et prévues.',
  'Épargne du mois': 'Virements vers l’épargne et les placements − retraits. Le taux rapporte ce montant aux revenus encaissés.',
  'Fin de mois estimée': 'Trésorerie + revenus attendus − factures impayées − charges prévues − échéances de dettes et de tontines. Estimation, hors dépenses non enregistrées.',
  'Solde budgétaire': 'Budget révisé du mois − dépenses payées dans la même devise.',
}
