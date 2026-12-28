/**
 * Dettes, prêts accordés et tontines. Emprunter n'est pas gagner, rembourser n'est pas dépenser : ces mouvements passent
 * par les comptes sans toucher aux revenus ni aux dépenses. Seuls les intérêts sont une dépense, ou un revenu pour un prêt.
 */
import { InvalidError, remove, save, type Clock } from './commands'
import { addDays, lastDay, monthOf, shiftDate, type ISODate, type Month } from './dates'
import { FEES_CATEGORY } from './defaults'
import { sum, type Currency } from './money'
import type { Debt, DebtMove, Doc, Draft } from './types'

type Core = Pick<Debt, 'kind' | 'amount' | 'payments'>
export const OTHER_INCOME = 'rev-9'
const alive = (doc: Doc) => doc.debts.filter((x) => !x.deletedAt)
export const movedTotal = (x: Core, way: 'in' | 'out') => sum(x.payments.filter((p) => p.way === way).map((p) => p.amount))
/** Sens d'une échéance ordinaire : on rembourse une dette, on cotise à une tontine, on encaisse un prêt. */
export const usualWay = (kind: Debt['kind']): 'in' | 'out' => (kind === 'pret' ? 'in' : 'out')

/** Reste à rembourser, ou à recouvrer pour un prêt. Négatif : trop versé. Une tontine n'a pas de reste, voir `worth`. */
export const owedOn = (x: Core): number => x.amount + (x.kind === 'dette' ? movedTotal(x, 'in') - movedTotal(x, 'out') : movedTotal(x, 'out') - movedTotal(x, 'in'))
/** Part du patrimoine : positive si l'on nous doit, négative si nous devons. Une tontine passe de l'un à l'autre quand le pot est reçu. */
export const worth = (x: Core): number => (x.kind === 'dette' ? -owedOn(x) : owedOn(x))
export const isSettled = (x: Debt): boolean => (x.kind === 'tontine' ? !!x.share && movedTotal(x, 'out') >= x.share * roundsLeft(x) && movedTotal(x, 'in') > 0 : owedOn(x) <= 0)
/** Tours encore à cotiser au début du suivi : ceux déjà payés avant sont comptés dans `amount`. */
const roundsLeft = (x: Debt) => Math.max(0, (x.rounds ?? 0) - (x.share ? Math.floor(x.amount / x.share) : 0))

const dateAt = (x: Debt, n: number): ISODate => (x.every === 'hebdo' ? addDays(x.first!, 7 * n) : shiftDate(x.first!, n))
export interface DebtDue { debt: Debt; date: ISODate; amount: number }
/** Échéances pas encore réglées jusqu'à `until`, retards compris. Ce qui est versé en avance éteint les premières. */
export function scheduleOf(x: Debt, until: ISODate): DebtDue[] {
  if (x.archived || x.deletedAt || !x.share || !x.first) return []
  const out: DebtDue[] = [], paid = movedTotal(x, usualWay(x.kind))
  let left = x.kind === 'tontine' ? x.share * roundsLeft(x) - paid : owedOn(x), n = Math.floor(paid / x.share), first = x.share * (n + 1) - paid
  for (; left > 0 && out.length < 600; n++) {
    const date = dateAt(x, n)
    if (date > until) break
    const amount = Math.min(left, first)
    out.push({ debt: x, date, amount })
    left -= amount; first = x.share
  }
  return out
}
export const nextOf = (x: Debt): DebtDue | undefined => scheduleOf(x, '2150-01-01')[0]
/** Tour du foyer : date prévue du pot, tant qu'il n'est pas reçu. */
export function potOf(x: Debt): { date: ISODate; amount: number } | null {
  if (x.kind !== 'tontine' || !x.turn || !x.share || !x.rounds || movedTotal(x, 'in') > 0) return null
  const n = x.turn - 1 - (x.rounds - roundsLeft(x))
  return n < 0 ? null : { date: dateAt(x, n), amount: x.share * x.rounds }
}
/** Ce que le foyer doit verser jusqu'à une date : dettes et cotisations. Un remboursement attendu d'un prêt n'y est jamais compté. */
export const debtDues = (doc: Doc, until: ISODate): DebtDue[] => alive(doc).filter((x) => x.kind !== 'pret').flatMap((x) => scheduleOf(x, until)).sort((a, b) => a.date.localeCompare(b.date))

/** Effet sur l'argent du mois : reçu moins versé, moins ce qui reste à verser. Zéro sans dette. */
export function debtMonth(doc: Doc, month: Month, today: ISODate, currency: Currency): number {
  const now = monthOf(today), mine = alive(doc).filter((x) => x.currency === currency)
  const moved = sum(mine.flatMap((x) => x.payments).filter((p) => monthOf(p.date) === month).map((p) => (p.way === 'in' ? p.amount : -p.amount)))
  const ahead = month < now ? [] : debtDues(doc, lastDay(month)).filter((d) => d.debt.currency === currency && (month === now || d.date >= month + '-01'))
  return moved - sum(ahead.map((d) => d.amount)) + 0
}

export const moveName = (x: Pick<Debt, 'kind' | 'name'>, way: 'in' | 'out'): string => `${{ dette: { in: 'Emprunt reçu', out: 'Remboursement' }, pret: { in: 'Remboursement reçu', out: 'Prêt accordé' }, tontine: { in: 'Pot reçu', out: 'Cotisation' } }[x.kind][way]} : ${x.name}`

export interface MoveInput { id: string; way: 'in' | 'out'; date: ISODate; accountId: string; amount: number; interest: number; method: string }
/** Ajoute un mouvement. `id` vient de l'écran : le même geste envoyé deux fois ne compte qu'une fois. */
export function moveDebt(doc: Doc, debtId: string, m: MoveInput, clock: Clock): Doc {
  const x = alive(doc).find((d) => d.id === debtId)
  if (!x) throw new InvalidError({ _: 'Cette fiche n’existe plus.' })
  if (x.payments.some((p) => p.id === m.id)) return doc
  if (!m.amount && !m.interest) throw new InvalidError({ paid: 'Indiquez un montant.' })
  const line: DebtMove = { id: m.id, way: m.way, date: m.date, accountId: m.accountId, amount: m.amount, accountAmount: m.amount, method: m.method }
  let next = m.amount ? save(doc, 'debts', { ...(x as Draft<Debt>), id: x.id, payments: [...x.payments, line] }, clock) : doc
  if (m.interest) {
    const kind = x.kind === 'pret' ? 'revenu' : 'depense'
    next = save(next, 'entries', { id: 'int-' + m.id, kind, title: 'Intérêts : ' + x.name, amount: m.interest, currency: x.currency, categoryId: kind === 'revenu' ? OTHER_INCOME : FEES_CATEGORY,
      memberId: doc.members.find((p) => p.common && !p.deletedAt)!.id, date: m.date, nature: 'variable', obligatory: kind === 'depense', unplanned: false, note: '',
      payments: [{ id: 'int-' + m.id, date: m.date, accountId: m.accountId, amount: m.interest, accountAmount: m.interest, method: m.method }] }, clock)
  }
  return next
}
/** Retire un mouvement et ses intérêts. L'ancienne liste reste dans l'historique de la fiche. */
export function undoMove(doc: Doc, debtId: string, moveId: string, clock: Clock): Doc {
  const x = alive(doc).find((d) => d.id === debtId)
  if (!x?.payments.some((p) => p.id === moveId)) return doc
  const next = save(doc, 'debts', { ...(x as Draft<Debt>), id: x.id, payments: x.payments.filter((p) => p.id !== moveId) }, clock)
  return next.entries.some((e) => e.id === 'int-' + moveId && !e.deletedAt) ? remove(next, 'entries', 'int-' + moveId, clock) : next
}
