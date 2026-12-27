/**
 * Épargne automatique d'un salaire, et clôture du mois vers la « Cagnotte ».
 * Tout passe par de vrais virements : les soldes, les bilans et la fusion entre appareils restent ceux du moteur.
 */
import { monthOf, showMonth, type ISODate, type Month } from './dates'
import { InvalidError, remove, save, setSettings, type Clock } from './commands'
import { LIQUID } from './defaults'
import { balance, live, SALARY } from './engine'
import { payDay, quickView } from './quick'
import type { Account, Doc, Transfer } from './types'

export const CAGNOTTE = 'acc-cagnotte', SAVINGS = 'acc-epargne'
export const closureId = (month: Month) => 'cloture-' + month
export const closureOf = (doc: Doc, month: Month): Transfer | undefined => live(doc.transfers).find((t) => t.id === closureId(month))
/** Note posée quand le virement est retiré avec son salaire : il pourra revenir avec lui. */
const WITHDRAWN = 'Retiré avec le salaire.'

/** Recrée une fiche partie à la corbeille sous le même identifiant, ou la crée. */
function put<K extends 'accounts' | 'transfers'>(doc: Doc, name: K, draft: Parameters<typeof save<K>>[2], clock: Clock): Doc {
  const list = doc[name] as (Account | Transfer)[]
  const old = list.find((x) => x.id === draft.id)
  if (!old?.deletedAt) return save(doc, name, draft, clock)
  const { deletedAt: _d, ...r } = old
  const back = { ...r, updatedAt: clock.now, history: [...r.history, { at: clock.now, action: 'restauration' as const }] }
  return save({ ...doc, [name]: list.map((x) => (x.id === old.id ? back : x)) }, name, draft, clock)
}

/** Compte d'épargne à identifiant fixe, ouvert au plus tard à la date voulue. */
function ensureAccount(doc: Doc, id: string, name: string, from: ISODate, clock: Clock): Doc {
  const a = doc.accounts.find((x) => x.id === id)
  if (a && !a.deletedAt && !a.archived && a.openingDate <= from) return doc
  return put(doc, 'accounts', { id, name: a?.name ?? name, type: 'epargne', currency: 'XOF', opening: a?.opening ?? 0,
    openingDate: a && a.openingDate < from ? a.openingDate : from, ownerId: doc.members.find((m) => m.common && !m.deletedAt)!.id, archived: false }, clock)
}

/** Active l'épargne du salaire d'une personne, à partir du premier jour du mois en cours. */
export function startAutoSave(doc: Doc, memberId: string, accountId: string, clock: Clock): Doc {
  const since = monthOf(clock.today) + '-01'
  const next = accountId ? doc : ensureAccount(doc, SAVINGS, 'Épargne du foyer', since, clock)
  return syncSavings(setSettings(next, { autoSave: { memberId, accountId: accountId || SAVINGS, since } }), clock)
}
export const stopAutoSave = (doc: Doc): Doc => { const { autoSave: _a, ...settings } = doc.settings; return { ...doc, settings } }

/**
 * Un virement par salaire reçu, identifié par le paiement : le rejouer ne crée jamais de doublon.
 * Salaire annulé ou corrigé : le virement suit. Un virement supprimé à la main n'est pas recréé.
 */
export function syncSavings(doc: Doc, clock: Clock): Doc {
  const rule = doc.settings.autoSave
  if (!rule) return doc
  const to = live(doc.accounts).find((a) => a.id === rule.accountId && !LIQUID.includes(a.type) && a.currency === 'XOF')
  if (!to) return doc
  const liquid = new Set(doc.accounts.filter((a) => a.currency === 'XOF' && LIQUID.includes(a.type)).map((a) => a.id))
  const wanted = new Map(live(doc.entries)
    .filter((e) => e.kind === 'revenu' && e.currency === 'XOF' && e.categoryId === SALARY && e.memberId === rule.memberId)
    .flatMap((e) => e.payments).filter((p) => p.date >= rule.since && p.date >= to.openingDate && liquid.has(p.accountId))
    .map((p) => ['ep-' + p.id, p]))
  let next = doc
  for (const [id, p] of wanted) {
    const old = next.transfers.find((t) => t.id === id)
    if (old?.deletedAt && old.note !== WITHDRAWN) continue
    if (old && !old.deletedAt && old.date === p.date && old.sent === p.accountAmount && old.fromId === p.accountId) continue
    try {
      next = put(next, 'transfers', { id, fromId: p.accountId, toId: old?.toId ?? to.id, date: p.date, sent: p.accountAmount, fees: 0, received: p.accountAmount, rateSource: '', note: 'Épargne automatique du salaire.' }, clock)
    } catch (e) { if (!(e instanceof InvalidError)) throw e }
  }
  for (const t of live(next.transfers)) if (t.id.startsWith('ep-') && !wanted.has(t.id) && t.date >= rule.since)
    next = remove(save(next, 'transfers', { ...t, note: WITHDRAWN }, clock), 'transfers', t.id, clock)
  return next
}

export interface Rest { id: string; name: string; left: number; keep: boolean }
/**
 * Ce qui n'a pas été dépensé, poste par poste. Une facture due est déduite, et une charge fixe jamais payée
 * n'est pas cochée d'office : elle reste peut-être à régler.
 */
export function closureView(doc: Doc, month: Month, today: ISODate) {
  const v = quickView(doc, month, today)
  const rests: Rest[] = v.lines.filter((l) => l.left - (l.due ?? 0) > 0)
    .map((l) => ({ id: l.categoryId, name: l.name, left: l.left - (l.due ?? 0), keep: l.fixed && !l.paid && !l.unused }))
  const over = v.lines.filter((l) => l.planned > 0 && l.left < 0).reduce((s, l) => s - l.left, 0)
    + v.outside.reduce((s, o) => s + o.actual, 0)
  return { currency: v.currency, rests, over, accounts: v.accounts, hasBudget: v.budget !== null }
}
/** Disponible sur le compte le jour de la clôture : on ne met pas de côté de l'argent qui n'y est pas. */
export const availableFor = (doc: Doc, accountId: string, month: Month, today: ISODate) => {
  const a = doc.accounts.find((x) => x.id === accountId)
  return a ? Math.max(0, Math.min(balance(doc, a, payDay(month, today)), balance(doc, a, today))) : 0
}

/** Ce que la clôture proposerait de mettre dans la Cagnotte, ou 0. Un mois sans budget propre ou sans dépense n'a rien à clôturer. */
export function awaitingClosure(doc: Doc, month: Month, today: ISODate): number {
  if (closureOf(doc, month) || !live(doc.budgets).some((b) => b.month === month && b.currency === 'XOF')) return 0
  const c = closureView(doc, month, today)
  if (c.currency !== 'XOF' || !quickView(doc, month, today).spent) return 0
  const best = Math.max(0, ...c.accounts.map((a) => availableFor(doc, a.id, month, today)))
  return Math.max(0, Math.min(c.rests.filter((r) => !r.keep).reduce((n, r) => n + r.left, 0) - c.over, best))
}

/** Revenus du mois hors salaire épargné, face aux dépenses prévues ou déjà plus élevées. Null sans épargne automatique ni budget. */
export function coverage(doc: Doc, month: Month, today: ISODate): { funds: number; needs: number; left: number } | null {
  const rule = doc.settings.autoSave, v = quickView(doc, month, today)
  if (!rule || v.currency !== 'XOF' || !v.budget) return null
  const s = v.salaries.find((l) => l.memberId === rule.memberId), funds = Math.max(0, v.income - (s ? (s.settled ? s.paid : Math.max(s.planned, s.paid)) : 0))
  const needs = v.lines.reduce((n, l) => n + (l.settled ? l.paid : Math.max(l.planned, l.paid)), 0) + v.outside.reduce((n, o) => n + o.actual, 0)
  return { funds, needs, left: funds - needs }
}

export function closeMonth(doc: Doc, x: { month: Month; fromId: string; amount: number; released: string[] }, clock: Clock): Doc {
  if (x.month > monthOf(clock.today)) throw new InvalidError({ _: 'Ce mois n’a pas encore commencé.' })
  if (closureOf(doc, x.month)) throw new InvalidError({ _: 'Ce mois est déjà clôturé.' })
  if (!Number.isSafeInteger(x.amount) || x.amount <= 0) throw new InvalidError({ _: 'Indiquez un montant supérieur à zéro.' })
  if (x.amount > availableFor(doc, x.fromId, x.month, clock.today)) throw new InvalidError({ _: 'Ce compte n’a pas assez d’argent disponible pour ce montant.' })
  const date = payDay(x.month, clock.today)
  const next = ensureAccount(doc, CAGNOTTE, 'Cagnotte', x.month + '-01', clock)
  return put(next, 'transfers', { id: closureId(x.month), fromId: x.fromId, toId: CAGNOTTE, date, sent: x.amount, fees: 0, received: x.amount,
    rateSource: '', note: `Clôture de ${showMonth(x.month).toLowerCase()}`, released: x.released }, clock)
}
export const reopenMonth = (doc: Doc, month: Month, clock: Clock): Doc => remove(doc, 'transfers', closureId(month), clock)
