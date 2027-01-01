/**
 * Retraits d'épargne : chacun dit combien, quand, pourquoi, pour quel poste et où l'argent est parti, et s'il faut le reconstituer.
 * Un retrait est un virement interne vers un compte courant. La dépense qu'il finance est enregistrée à part et ne compte qu'une fois ;
 * ce qui n'en a pas été dépensé reste visible dans l'argent disponible.
 */
import { sum, type Currency } from './money'
import { addDays, monthOf, showDate, type ISODate, type Month } from './dates'
import { InvalidError, save, type Clock } from './commands'
import { CAGNOTTE, isSaving, isUnused, LIQUID } from './defaults'
import { balance, consolidate, live, paidAmount, refundedAmount } from './engine'
import { findBudget } from './budget'
import { adoptBudget } from './quick'
import { put } from './pots'
import { savingsView, spendable } from './savings'
import type { Account, Doc, Draft, Entry, FundingSource, SavingUse, Transfer } from './types'

export interface Withdraw {
  /** Marque du geste, créée à l'ouverture de la fenêtre : la rejouer ne crée jamais un second retrait. */
  op: string
  fromId: string; toId: string; amount: number; fees: number; date: ISODate
  /** Montant arrivé, si les deux comptes n'ont pas la même devise. */
  received?: number; rateSource?: string
  reason: string; categoryId: string; destination: string; note: string
  rebuild: boolean; rebuildBy: string
}
const isPocket = (a: Account | undefined) => a?.type === 'epargne'
const isLiquid = (a: Account | undefined) => !!a && LIQUID.includes(a.type)
export const isWithdrawal = (doc: Doc, t: Pick<Transfer, 'fromId' | 'toId'>) => isPocket(doc.accounts.find((a) => a.id === t.fromId)) && isLiquid(doc.accounts.find((a) => a.id === t.toId))

/** Enregistre un retrait, ou corrige celui dont l'identifiant est donné. */
export function withdrawSavings(doc: Doc, x: Withdraw, clock: Clock, id = 'ret-' + x.op): Doc {
  const old = live(doc.transfers).find((t) => t.id === id)
  if (old && id === 'ret-' + x.op) return doc
  const from = live(doc.accounts).find((a) => a.id === x.fromId), to = live(doc.accounts).find((a) => a.id === x.toId), e: Record<string, string> = {}
  if (!isPocket(from)) e.fromId = 'Choisissez l’épargne concernée.'
  if (!isLiquid(to)) e.toId = 'Choisissez le compte qui reçoit l’argent.'
  if (!Number.isSafeInteger(x.amount) || x.amount <= 0) e.amount = 'Indiquez un montant supérieur à zéro.'
  if (!x.reason.trim()) e.reason = 'Indiquez pourquoi cet argent est retiré.'
  if (!live(doc.categories).some((c) => c.id === x.categoryId && c.kind === 'depense')) e.categoryId = 'Choisissez une catégorie.'
  if (!x.destination.trim()) e.destination = 'Indiquez où va cet argent.'
  if (x.rebuild && (!x.rebuildBy || x.rebuildBy < x.date)) e.rebuildBy = 'Indiquez une date après le retrait.'
  if (x.date > clock.today) e.date = 'Choisissez une date passée ou celle du jour.'
  if (Object.keys(e).length) throw new InvalidError(e)
  const clear: Doc = old ? { ...doc, transfers: doc.transfers.filter((t) => t.id !== id) } : doc, out = x.amount + x.fees
  if (out > spendable(clear, x.fromId, x.date, clock.today)) throw new InvalidError({ amount: 'Ce montant dépasse ce que contient cette épargne.' })
  const before = balance(clear, from!, x.date), same = from!.currency === to!.currency
  return put(doc, 'transfers', { ...(old ?? {}), id, fromId: x.fromId, toId: x.toId, date: x.date, sent: x.amount, fees: x.fees, received: same ? x.amount : x.received ?? 0, rateSource: same ? '' : x.rateSource ?? '', note: x.note.trim(),
    use: { reason: x.reason.trim(), categoryId: x.categoryId, destination: x.destination.trim(), before, after: before - out, rebuild: x.rebuild, ...(x.rebuild ? { rebuildBy: x.rebuildBy } : {}) } }, clock)
}

/** D'où vient vraiment cet argent : des versements de ce mois-ci tant qu'ils suffisent, sinon des mois précédents. */
export function sourceOf(doc: Doc, accountId: string, amount: number, date: ISODate): FundingSource {
  if (accountId === CAGNOTTE) return 'report'
  const month = monthOf(date), a = doc.accounts.find((x) => x.id === accountId)
  if (a && /urgence/i.test(a.name)) return 'urgence'
  const moved = sum(live(doc.transfers).filter((t) => monthOf(t.date) === month).map((t) => (t.toId === accountId ? t.received : t.fromId === accountId ? -t.sent - t.fees : 0)))
  return moved >= amount ? 'epargne-mois' : 'epargne-passee'
}

/** Précisions d'une dépense payée directement par l'épargne : motif obligatoire, solde avant et après. */
export function directUse(doc: Doc, x: { accountId: string; amount: number; date: ISODate; reason: string; categoryId: string; destination: string; rebuild: boolean; rebuildBy: string }, clock: Clock): SavingUse {
  const a = doc.accounts.find((y) => y.id === x.accountId)!, e: Record<string, string> = {}
  if (!x.reason.trim()) e.reason = 'Indiquez pourquoi cet argent est retiré.'
  if (!x.destination.trim()) e.destination = 'Indiquez où va cet argent.'
  if (x.rebuild && (!x.rebuildBy || x.rebuildBy < x.date)) e.rebuildBy = 'Indiquez une date après le retrait.'
  if (x.amount > spendable(doc, x.accountId, x.date, clock.today)) e.amount = 'Ce montant dépasse ce que contient cette épargne.'
  if (Object.keys(e).length) throw new InvalidError(e)
  const before = balance(doc, a, x.date)
  return { reason: x.reason.trim(), categoryId: x.categoryId, destination: x.destination.trim(), before, after: before - x.amount, rebuild: x.rebuild, ...(x.rebuild ? { rebuildBy: x.rebuildBy } : {}) }
}
export interface FundedExpense { title: string; memberId: string; unplanned: boolean; beneficiary?: string; source?: FundingSource }
/** Dépense payée avec l'épargne : le retrait et la dépense naissent ensemble, liés, et ne comptent chacun qu'une fois. */
export function spendSavings(doc: Doc, x: Withdraw, e: FundedExpense, clock: Clock): Doc {
  const id = 'dep-' + x.op
  if (live(doc.entries).some((y) => y.id === id)) return doc
  const source = e.source ?? sourceOf(doc, x.fromId, x.amount, x.date), next = withdrawSavings(doc, x, clock), to = next.accounts.find((a) => a.id === x.toId)!, c = next.categories.find((k) => k.id === x.categoryId)!, paid = next.transfers.find((t) => t.id === 'ret-' + x.op)!.received
  return save(next, 'entries', { id, kind: 'depense', title: e.title.trim() || x.reason.trim(), amount: paid, currency: to.currency, categoryId: x.categoryId, memberId: e.memberId, date: x.date, nature: c.nature, obligatory: c.obligatory, unplanned: e.unplanned, note: x.note.trim(),
    payments: [{ id: 'pay-' + x.op, date: x.date, accountId: x.toId, amount: paid, accountAmount: paid, method: to.type === 'especes' ? 'Espèces' : to.type === 'mobile' ? 'Mobile Money' : 'Virement' }],
    reason: x.reason.trim(), ...(e.beneficiary?.trim() ? { beneficiary: e.beneficiary.trim() } : { beneficiary: x.destination.trim() }), source, withdrawalId: 'ret-' + x.op } as Draft<Entry>, clock)
}

export interface Withdrawal {
  id: string; date: ISODate; amount: number; currency: Currency; pocketId: string; pocket: string
  reason: string; categoryId: string; destination: string; before: number; after: number
  rebuild: boolean; rebuildBy?: ISODate; rebuilt: number; toRebuild: number
  /** Dépenses reliées, et part du retrait qui n'a pas été dépensée. Null si aucune dépense n'est reliée. */
  expenses: Entry[]; spent: number; unspent: number | null
  /** Motif, catégorie et destination sont tous connus. */
  justified: boolean
  transfer?: Transfer; entry?: Entry
  /** Pris sur l'argent non utilisé, pas sur l'épargne. */
  unused: boolean
}
/** Tout ce qui est sorti des épargnes, du plus récent au plus ancien, retraits d'avant la 8.0 compris. */
export function withdrawals(doc: Doc): Withdrawal[] {
  const name = (id: string) => doc.accounts.find((a) => a.id === id)?.name ?? '', out: Withdrawal[] = []
  const back = new Map<string, number>()
  for (const t of live(doc.transfers)) if (t.rebuilds) back.set(t.rebuilds, (back.get(t.rebuilds) ?? 0) + t.received)
  for (const t of live(doc.transfers)) {
    if (!isWithdrawal(doc, t)) continue
    const a = doc.accounts.find((x) => x.id === t.fromId)!, amount = t.sent + t.fees, expenses = live(doc.entries).filter((e) => e.withdrawalId === t.id), spent = sum(expenses.map((e) => paidAmount(e) - refundedAmount(e))), rebuilt = back.get(t.id) ?? 0, before = t.use?.before ?? balance(doc, a, t.date) + amount
    out.push({ id: t.id, date: t.date, amount, currency: a.currency, pocketId: a.id, pocket: a.name, reason: t.use?.reason ?? '', categoryId: t.use?.categoryId ?? '', destination: t.use?.destination ?? name(t.toId), before, after: t.use?.after ?? before - amount,
      rebuild: !!t.use?.rebuild, ...(t.use?.rebuildBy ? { rebuildBy: t.use.rebuildBy } : {}), rebuilt, toRebuild: t.use?.rebuild ? Math.max(0, amount - rebuilt) : 0, expenses, spent, unspent: expenses.length ? Math.max(0, t.received - spent) : null, justified: !!t.use, transfer: t, unused: isUnused(a) })
  }
  // Dépense payée directement depuis une épargne, comme les versions précédentes le permettaient.
  for (const e of live(doc.entries)) if (e.kind === 'depense') for (const p of e.payments) {
    const a = doc.accounts.find((x) => x.id === p.accountId)
    if (!isPocket(a)) continue
    const after = balance(doc, a!, p.date)
    out.push({ id: p.id, date: p.date, amount: p.accountAmount, currency: a!.currency, pocketId: a!.id, pocket: a!.name, reason: e.use?.reason || e.reason || e.title, categoryId: e.categoryId, destination: e.use?.destination || e.beneficiary || e.title, before: e.use?.before ?? after + p.accountAmount, after: e.use?.after ?? after,
      rebuild: !!e.use?.rebuild, ...(e.use?.rebuildBy ? { rebuildBy: e.use.rebuildBy } : {}), rebuilt: back.get(p.id) ?? 0, toRebuild: e.use?.rebuild ? Math.max(0, p.accountAmount - (back.get(p.id) ?? 0)) : 0, expenses: [e], spent: p.accountAmount, unspent: 0, justified: true, entry: e, unused: isUnused(a) })
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

/** Remet dans l'épargne ce qui en avait été retiré. C'est un versement comme un autre, relié au retrait qu'il répare. */
export function rebuildSavings(doc: Doc, x: { op: string; withdrawalId: string; fromId: string; amount: number; date: ISODate }, clock: Clock): Doc {
  if (live(doc.transfers).some((t) => t.id === 'rec-' + x.op)) return doc
  const w = withdrawals(doc).find((y) => y.id === x.withdrawalId), from = live(doc.accounts).find((a) => a.id === x.fromId)
  if (!w?.toRebuild) throw new InvalidError({ _: 'Ce retrait est déjà reconstitué.' })
  if (!isLiquid(from) || from!.currency !== w.currency) throw new InvalidError({ fromId: 'Choisissez un compte courant dans la même devise.' })
  if (!Number.isSafeInteger(x.amount) || x.amount <= 0) throw new InvalidError({ amount: 'Indiquez un montant supérieur à zéro.' })
  if (x.amount > w.toRebuild) throw new InvalidError({ amount: 'Ce montant dépasse ce qui reste à reconstituer.' })
  if (x.date < w.date || x.date > clock.today) throw new InvalidError({ date: 'Choisissez une date entre le retrait et aujourd’hui.' })
  if (x.amount > spendable(doc, x.fromId, x.date, clock.today)) throw new InvalidError({ amount: 'Ce compte n’a pas assez d’argent disponible.' })
  return save(doc, 'transfers', { id: 'rec-' + x.op, fromId: x.fromId, toId: w.pocketId, date: x.date, sent: x.amount, fees: 0, received: x.amount, rateSource: '', note: `Reconstitution du retrait du ${showDate(w.date)}`, rebuilds: w.id }, clock)
}

/** Objectif du mois et épargne prévue, repris du dernier mois qui en a un. */
export function savingPlan(doc: Doc, month: Month): { goal: number; planned: number; own: boolean } | null {
  const c = doc.settings.displayCurrency, list = live(doc.budgets).filter((b) => b.currency === c && b.saving && b.month <= month).sort((a, b) => b.month.localeCompare(a.month))
  return list[0] ? { ...list[0].saving!, own: list[0].month === month } : null
}
export function setSavingPlan(doc: Doc, month: Month, saving: { goal: number; planned: number }, clock: Clock): Doc {
  const c = doc.settings.displayCurrency, next = adoptBudget(doc, month, c, clock), b = findBudget(next, month, c)
  if (!b) throw new InvalidError({ _: 'Préparez d’abord le budget de ce mois.' })
  if (![saving.goal, saving.planned].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new InvalidError({ goal: 'Montant illisible.' })
  return save(next, 'budgets', { ...b, saving }, clock)
}

export interface SavingsMonth {
  currency: Currency; goal: number | null; planned: number | null
  /** Épargne au premier jour, versements du mois dont reconstitutions, retraits, autres mouvements (ouverture, ajustement), épargne en fin de mois. */
  opening: number; deposits: number; rebuilt: number; withdrawn: number; other: number; closing: number
  net: number
  /** Épargne nette rapportée à l'objectif, en pour cent. */
  rate: number | null; left: number
  /** Retraits qui ont payé des dépenses, et reste à reconstituer, tous mois confondus. */
  spent: number; toRebuild: number; list: Withdrawal[]; yearStart: number; year: number
}
/** `mixed` : ancien calcul, argent non utilisé compris. Il ne sert qu'à relire un rapport gardé avant la 8.1. */
export function savingsMonth(doc: Doc, month: Month, today: ISODate, mixed = false): SavingsMonth {
  const currency = doc.settings.displayCurrency, v = savingsView(doc, month, today, mixed), plan = savingPlan(doc, month), all = live(doc.accounts).filter(mixed ? isPocket : isSaving)
  const total = (l: { amount: number; currency: Currency; date?: ISODate }[]) => consolidate(doc, l, today).total, held = (d: ISODate) => total(all.map((a) => ({ amount: balance(doc, a, d), currency: a.currency, date: d })))
  const first = month + '-01', next = addDays(month + '-28', 4).slice(0, 7) + '-01', end = addDays(next, -1), closing = held(end < today ? end : today), inMonth = v.moves.filter((m) => monthOf(m.date) === month)
  // Un compte ouvert dans le mois apporte son solde d'ouverture : il figure à part, ce n'est pas un versement.
  const opening = held(addDays(first, -1)), deposits = total(inMonth.filter((m) => m.kind === 'versement')), withdrawn = total(inMonth.filter((m) => m.kind === 'retrait')), net = deposits - withdrawn
  const list = withdrawals(doc).filter((w) => mixed || !w.unused), here = list.filter((w) => monthOf(w.date) === month), goal = plan?.goal ?? null, yearStart = held(addDays(month.slice(0, 4) + '-01-01', -1))
  return { currency, goal, planned: plan?.planned ?? null, opening, deposits, rebuilt: total(inMonth.filter((m) => m.transfer?.rebuilds)), withdrawn, other: closing - opening - net, closing, net,
    rate: goal ? Math.round((net * 1000) / goal) / 10 : null, left: Math.max(0, (goal ?? 0) - net), spent: total(here.map((w) => ({ amount: w.spent, currency: w.currency }))), toRebuild: total(list.map((w) => ({ amount: w.toRebuild, currency: w.currency }))), list: here, yearStart, year: closing - yearStart }
}
