/**
 * Alimenter l'épargne : toujours un geste volontaire, jamais un virement décidé par l'application.
 * Un versement est un virement interne. Il n'est ni un revenu ni une dépense, et le patrimoine ne change pas.
 */
import { addDays, monthOf, type ISODate, type Month } from './dates'
import { InvalidError, remove, save, setSettings, type Clock } from './commands'
import { balance, consolidate, live, movements, SALARY, type Consolidated } from './engine'
import { isSaving, isUnused, LIQUID } from './defaults'
import { lastMonths } from './series'
import { ensureAccount, put, SAVINGS, WITHDRAWN } from './pots'
import type { Currency } from './money'
import type { Account, Doc, Entry, Payment, Transfer } from './types'

/** Paiement de salaire qu'un virement a mis de côté. Avant la 6.0, seul l'identifiant du virement le disait. */
export const salaryOfTransfer = (t: Transfer): string | null => t.salaryId ?? (t.id.startsWith('ep-') ? t.id.slice(3) : null)

export interface SalarySource { id: string; entry: Entry; accountId: string; currency: Currency; date: ISODate; amount: number; moved: number
  /** Ce qui peut encore partir : le reste du salaire, sans dépasser l'argent présent sur le compte. */
  left: number }
const isSalary = (e: Entry) => e.kind === 'revenu' && e.categoryId === SALARY

/** Plus petit solde du compte entre la date du virement et aujourd'hui : l'argent vraiment disponible. */
export function spendable(doc: Doc, accountId: string, date: ISODate, today: ISODate): number {
  const a = doc.accounts.find((x) => x.id === accountId && !x.deletedAt)
  if (!a) return 0
  const days = [date, ...movements(doc, a.id).map((m) => m.date).filter((d) => d > date && d <= today), today]
  return Math.max(0, Math.min(...days.map((d) => balance(doc, a, d))))
}

/** Salaires réellement reçus sur un compte courant, du plus récent au plus ancien. */
export function salarySources(doc: Doc, today: ISODate): SalarySource[] {
  const moved = new Map<string, number>()
  for (const t of live(doc.transfers)) { const id = salaryOfTransfer(t); if (id) moved.set(id, (moved.get(id) ?? 0) + t.sent) }
  const liquid = new Map(live(doc.accounts).filter((a) => LIQUID.includes(a.type)).map((a) => [a.id, a]))
  return live(doc.entries).filter(isSalary).flatMap((entry) => entry.payments.flatMap((p): SalarySource[] => {
    const a = liquid.get(p.accountId)
    if (!a || p.date > today) return []
    const used = moved.get(p.id) ?? 0
    return [{ id: p.id, entry, accountId: a.id, currency: a.currency, date: p.date, amount: p.accountAmount, moved: used, left: Math.max(0, Math.min(p.accountAmount - used, spendable(doc, a.id, today, today))) }]
  })).sort((a, b) => b.date.localeCompare(a.date))
}

export interface Feed {
  /** Marque du geste, créée à l'ouverture de la fenêtre : la rejouer ne crée jamais un second versement. */
  op: string
  /** Salaire d'origine, ou null pour un montant libre pris sur un compte. */
  salaryId: string | null
  fromId: string
  /** Vide : ouvrir « Épargne du foyer ». */
  toId: string
  amount: number; date: ISODate; note: string
}
export function feedSavings(doc: Doc, x: Feed, clock: Clock): Doc {
  if (doc.transfers.some((t) => t.id === 'epv-' + x.op && !t.deletedAt)) return doc
  const source = x.salaryId ? salarySources(doc, clock.today).find((s) => s.id === x.salaryId) : undefined
  if (x.salaryId && !source) throw new InvalidError({ salary: 'Ce salaire n’est plus enregistré comme reçu.' })
  const fromId = source?.accountId ?? x.fromId, from = live(doc.accounts).find((a) => a.id === fromId)
  if (!from || !LIQUID.includes(from.type)) throw new InvalidError({ salary: 'Choisissez d’où vient l’argent.' })
  if (!Number.isSafeInteger(x.amount) || x.amount <= 0) throw new InvalidError({ amount: 'Indiquez un montant supérieur à zéro.' })
  if (source && x.date < source.date) throw new InvalidError({ date: 'La date précède la réception du salaire.' })
  if (x.date > clock.today) throw new InvalidError({ date: 'Choisissez une date passée ou celle du jour.' })
  if (source && x.amount > source.amount - source.moved) throw new InvalidError({ amount: source.moved ? 'Une partie de ce salaire est déjà à l’épargne : ce montant dépasse le reste.' : 'Ce montant dépasse le salaire reçu.' })
  if (x.amount > spendable(doc, fromId, x.date, clock.today)) throw new InvalidError({ amount: 'Ce compte n’a pas assez d’argent disponible.' })
  if (!x.toId && from.currency !== 'XOF') throw new InvalidError({ toId: 'Choisissez une épargne dans la même devise.' })
  const next = x.toId ? doc : ensureAccount(doc, SAVINGS, 'Épargne du foyer', monthOf(x.date) + '-01', clock), toId = x.toId || SAVINGS
  const to = live(next.accounts).find((a) => a.id === toId)
  if (!to || LIQUID.includes(to.type) || to.currency !== from.currency) throw new InvalidError({ toId: 'Choisissez une épargne dans la même devise.' })
  // Salaire entier : identifiant tiré du salaire. Deux téléphones qui le versent en même temps écrivent le même virement.
  const whole = source && !source.moved && x.amount === source.amount
  return put(next, 'transfers', { id: whole ? 'ep-' + source.id : 'epv-' + x.op, fromId, toId, date: x.date, sent: x.amount, fees: 0, received: x.amount, rateSource: '', note: x.note.trim(), ...(source ? { salaryId: source.id } : {}) }, clock)
}
export const cancelFeed = (doc: Doc, id: string, clock: Clock): Doc => (doc.transfers.some((t) => t.id === id && !t.deletedAt) ? remove(doc, 'transfers', id, clock) : doc)

const salaryPayments = (doc: Doc) => new Map(live(doc.entries).filter(isSalary).flatMap((entry) => entry.payments.map((p): [string, { entry: Entry; p: Payment }] => [p.id, { entry, p }])))
/**
 * Un salaire annulé ou corrigé à la baisse emmène son versement : l'épargne ne garde jamais un argent qui n'a pas été reçu.
 * Rétablir ce salaire rétablit le versement retiré avec lui. Rien n'est créé que l'utilisateur n'ait d'abord versé lui-même.
 */
export function followSalaries(before: Doc, after: Doc, clock: Clock): Doc {
  if (before.entries === after.entries || !after.transfers.some(salaryOfTransfer)) return after
  const old = salaryPayments(before), now = salaryPayments(after)
  let next = after
  for (const t of after.transfers) {
    const id = salaryOfTransfer(t)
    if (!id) continue
    const was = old.get(id), is = now.get(id)
    try {
      if (!t.deletedAt && was && !is) {
        const heir = live(after.entries).find((e) => e.id === was.entry.id)?.payments.find((p) => p.accountId === t.fromId && !old.has(p.id)), kept = heir ? Math.min(t.sent, heir.accountAmount) : 0
        next = heir ? save(next, 'transfers', { ...t, salaryId: heir.id, ...(kept < t.sent ? { sent: kept, received: kept } : {}) }, clock) : remove(save(next, 'transfers', { ...t, note: WITHDRAWN }, clock), 'transfers', t.id, clock)
      } else if (!t.deletedAt && was && is && is.p.accountAmount < was.p.accountAmount && t.sent > is.p.accountAmount)
        next = save(next, 'transfers', { ...t, sent: is.p.accountAmount, received: is.p.accountAmount }, clock)
      else if (t.deletedAt && t.note === WITHDRAWN && !was && is && is.p.accountAmount >= t.sent) next = put(next, 'transfers', { ...t, note: '' }, clock)
    } catch (e) { if (!(e instanceof InvalidError)) throw e }
  }
  return next
}

/** L'ancienne épargne automatique s'arrête : ses virements déjà faits restent, aucun autre ne sera créé. */
export const stopAutoSave = (doc: Doc): Doc => { const { autoSave, ...settings } = doc.settings; return autoSave ? setSettings({ ...doc, settings }, {}) : doc }

export type MoveKind = 'versement' | 'retrait' | 'interne' | 'ajustement'
export interface SavingsMove { key: string; kind: MoveKind; amount: number; currency: Currency; date: ISODate; label: string; pocket: string; note: string; transfer?: Transfer }
export interface SavingsView {
  pockets: { account: Account; balance: number }[]
  total: Consolidated; monthIn: Consolidated; monthOut: Consolidated; allIn: Consolidated; allOut: Consolidated
  moves: SavingsMove[]
  months: { month: Month; in: number; out: number; total: number }[]
}
export const pocketsOf = (doc: Doc) => live(doc.accounts).filter((a) => isSaving(a) && !a.archived)
/** Argent prévu et non utilisé, mis à part à la clôture : jamais compté dans l'épargne. */
export const unusedHeld = (doc: Doc, day: ISODate, today = day): Consolidated => consolidate(doc, live(doc.accounts).filter(isUnused).map((a) => ({ amount: balance(doc, a, day), currency: a.currency, date: day })), today)

export function savingsView(doc: Doc, month: Month, today: ISODate, mixed = false): SavingsView {
  const all = live(doc.accounts).filter((a) => isSaving(a) || (mixed && isUnused(a))), ids = new Set(all.map((a) => a.id)), name = (id: string) => doc.accounts.find((a) => a.id === id)?.name ?? ''
  const transfers = new Map(live(doc.transfers).map((t) => [t.id, t])), moves: SavingsMove[] = []
  for (const a of all) for (const m of movements(doc, a.id)) {
    const t = transfers.get(m.ref), base = { key: a.id + m.ref + moves.length, amount: Math.abs(m.amount), currency: a.currency, date: m.date, pocket: a.name }
    if (t) {
      const inside = ids.has(t.fromId) && ids.has(t.toId)
      if (inside && m.amount > 0) continue
      moves.push({ ...base, kind: inside ? 'interne' : m.amount > 0 ? 'versement' : 'retrait', label: inside ? `${name(t.fromId)} vers ${name(t.toId)}` : m.amount > 0 ? `De ${name(t.fromId)}` : `Vers ${name(t.toId)}`, note: t.note === WITHDRAWN ? '' : t.note, transfer: t })
    } else if (m.label.startsWith('Ajustement')) moves.push({ ...base, amount: m.amount, kind: 'ajustement', label: m.label, note: '' })
    else moves.push({ ...base, kind: m.amount > 0 ? 'versement' : 'retrait', label: m.label, note: '' })
  }
  moves.sort((a, b) => b.date.localeCompare(a.date))
  const of = (kind: MoveKind, test: (d: ISODate) => boolean = () => true) => consolidate(doc, moves.filter((m) => m.kind === kind && test(m.date)), today)
  const held = (d: ISODate) => consolidate(doc, all.map((a) => ({ amount: balance(doc, a, d), currency: a.currency, date: d })), today)
  const inMonth = (m: Month) => (d: ISODate) => monthOf(d) === m
  return { pockets: all.filter((a) => !a.archived).map((account) => ({ account, balance: balance(doc, account, today) })), total: held(today),
    monthIn: of('versement', inMonth(month)), monthOut: of('retrait', inMonth(month)), allIn: of('versement'), allOut: of('retrait'), moves,
    months: lastMonths(monthOf(today), 12).map((m) => { const next = addDays(m + '-28', 4).slice(0, 7) + '-01', end = addDays(next, -1); return { month: m, in: of('versement', inMonth(m)).total, out: of('retrait', inMonth(m)).total, total: held(end < today ? end : today).total } }) }
}

/** Patrimoine suivi : tous les comptes, trésorerie, épargne et placements. Un virement interne ne le change pas. */
export const wealth = (doc: Doc, today: ISODate): Consolidated => consolidate(doc, live(doc.accounts).map((a) => ({ amount: balance(doc, a, today), currency: a.currency, date: today })), today)
