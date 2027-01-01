/**
 * Clôture du mois vers la « Cagnotte », et comptes d'épargne ouverts par l'application.
 * Tout passe par de vrais virements : les soldes, les bilans et la fusion entre appareils restent ceux du moteur.
 */
import { monthOf, showMonth, type ISODate, type Month } from './dates'
import { InvalidError, remove, save, type Clock } from './commands'
import { balance, live } from './engine'
import { CAGNOTTE } from './defaults'
import { closureOf, findBudget } from './budget'
import { keepReport } from './report'
import { adoptBudget, monthBalance, payDay, quickView } from './quick'
import type { Account, Doc, MonthLog, Transfer } from './types'

export const SAVINGS = 'acc-epargne'
export { CAGNOTTE }
export const closureId = (month: Month) => 'cloture-' + month
export { closureOf }
/** Note posée quand le virement est retiré avec son salaire : il pourra revenir avec lui. */
export const WITHDRAWN = 'Retiré avec le salaire.'

/** Recrée une fiche partie à la corbeille sous le même identifiant, ou la crée. */
export function put<K extends 'accounts' | 'transfers'>(doc: Doc, name: K, draft: Parameters<typeof save<K>>[2], clock: Clock): Doc {
  const list = doc[name] as (Account | Transfer)[]
  const old = list.find((x) => x.id === draft.id)
  if (!old?.deletedAt) return save(doc, name, draft, clock)
  const { deletedAt: _d, ...r } = old
  const back = { ...r, updatedAt: clock.now, history: [...r.history, { at: clock.now, action: 'restauration' as const }] }
  return save({ ...doc, [name]: list.map((x) => (x.id === old.id ? back : x)) }, name, draft, clock)
}

/** Compte d'épargne à identifiant fixe, ouvert au plus tard à la date voulue. */
export function ensureAccount(doc: Doc, id: string, name: string, from: ISODate, clock: Clock): Doc {
  const a = doc.accounts.find((x) => x.id === id)
  if (a && !a.deletedAt && !a.archived && a.openingDate <= from) return doc
  return put(doc, 'accounts', { id, name: a?.name ?? name, type: 'epargne', currency: 'XOF', opening: a?.opening ?? 0,
    openingDate: a && a.openingDate < from ? a.openingDate : from, ownerId: doc.members.find((m) => m.common && !m.deletedAt)!.id, archived: false }, clock)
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

/** Dépassement du budget total d'un mois pas encore clôturé, ou 0. */
export function awaitingOver(doc: Doc, month: Month, today: ISODate): number {
  const v = quickView(doc, month, today)
  return v.currency !== 'XOF' || v.budget !== 'propre' || closureOf(doc, month) ? 0 : Math.max(0, -monthBalance(doc, v).left)
}

/** Inscrit la clôture ou la réouverture au suivi du mois. */
function logMonth(doc: Doc, month: Month, action: MonthLog['action'], reason: string, clock: Clock): Doc {
  const b = findBudget(doc, month, 'XOF')
  return b ? save(doc, 'budgets', { ...b, log: [...(b.log ?? []), { id: crypto.randomUUID(), at: clock.now, action, reason: reason.trim(), ...(clock.by ? { by: clock.by } : {}) }] }, clock) : doc
}
/** Un montant nul clôture sans rien verser : budget dépassé, ou argent laissé sur le compte. */
export function closeMonth(doc: Doc, x: { month: Month; fromId: string; amount: number; released: string[] }, clock: Clock): Doc {
  if (x.month > monthOf(clock.today)) throw new InvalidError({ _: 'Ce mois n’a pas encore commencé.' })
  if (closureOf(doc, x.month)) throw new InvalidError({ _: 'Ce mois est déjà clôturé.' })
  if (!Number.isSafeInteger(x.amount) || x.amount < 0) throw new InvalidError({ _: 'Montant illisible.' })
  if (!x.amount) {
    const next = adoptBudget(doc, x.month, 'XOF', clock), b = findBudget(next, x.month, 'XOF')
    if (!b) throw new InvalidError({ _: 'Ce mois n’a pas de budget à clôturer.' })
    return keepReport(logMonth(save(next, 'budgets', { ...b, closed: { released: x.released } }, clock), x.month, 'clôture', '', clock), x.month, clock)
  }
  if (x.amount > availableFor(doc, x.fromId, x.month, clock.today)) throw new InvalidError({ _: 'Ce compte n’a pas assez d’argent disponible pour ce montant.' })
  const date = payDay(x.month, clock.today)
  const next = ensureAccount(doc, CAGNOTTE, 'Cagnotte', x.month + '-01', clock)
  const done = put(next, 'transfers', { id: closureId(x.month), fromId: x.fromId, toId: CAGNOTTE, date, sent: x.amount, fees: 0, received: x.amount,
    rateSource: '', note: `Clôture de ${showMonth(x.month).toLowerCase()}`, released: x.released }, clock)
  return keepReport(logMonth(done, x.month, 'clôture', '', clock), x.month, clock)
}
/** Réouverture voulue : le motif et la date restent écrits, le rapport de la clôture aussi. */
export function reopenMonth(given: Doc, month: Month, clock: Clock, reason = ''): Doc {
  const doc = logMonth(given, month, 'réouverture', reason, clock), b = findBudget(doc, month, 'XOF'), open = b?.closed ? save(doc, 'budgets', (({ closed: _c, ...r }) => r)(b), clock) : doc
  return live(open.transfers).some((t) => t.id === closureId(month)) ? remove(open, 'transfers', closureId(month), clock) : open
}
