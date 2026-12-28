/** Désaccords entre deux appareils : les deux versions d'une fiche sont gardées jusqu'au choix du foyer. */
import { format, sum, type Currency } from './money'
import { showDate } from './dates'
import { InvalidError, remove, save, type Clock } from './commands'
import type { Base, CollectionName, DebtMove, Doc, Draft, Entry, Payment, RecordOf } from './types'

/** Fiches dont une double version peut changer un solde. */
export const DISPUTABLE = ['entries', 'transfers', 'adjustments', 'accounts', 'debts'] as const satisfies CollectionName[]
export type Disputable = (typeof DISPUTABLE)[number]
export type Choice = 'mine' | 'other' | 'both'
export interface OpenDispute { collection: Disputable; id: string; name: string; mine: string[]; other: string[]; both: string | null }

const META = ['id', 'createdAt', 'updatedAt', 'history', 'dispute']
const fieldsOf = (x: object) => Object.fromEntries(Object.entries(x).filter(([k]) => !META.includes(k)))
const payments = (v: unknown) => (Array.isArray(v) ? (v as Payment[]) : [])
/** Paiements des deux versions, chacun une seule fois. */
const union = (a: Payment[], b: Payment[]) => [...a, ...b.filter((p) => !a.some((x) => x.id === p.id))]

function describe(doc: Doc, collection: Disputable, r: Record<string, unknown>): string[] {
  if (r.deletedAt) return ['Fiche supprimée']
  const account = (id: unknown) => doc.accounts.find((a) => a.id === id), f = (n: unknown, c: Currency | undefined) => format(Number(n), c ?? 'XOF'), day = (d: unknown) => showDate(String(d))
  switch (collection) {
    case 'entries': {
      const c = r.currency as Currency, line = (word: string) => (p: Payment) => `${word} ${f(p.amount, c)} le ${day(p.date)}, ${account(p.accountId)?.name ?? 'compte inconnu'}${account(p.accountId)?.currency !== c ? ` (${f(p.accountAmount, account(p.accountId)?.currency)} sur le compte)` : ''}`
      const paid = payments(r.payments)
      return [`Montant ${f(r.amount, c)}`, ...(paid.length ? paid.map(line(r.kind === 'revenu' ? 'Reçu' : 'Payé')) : ['Aucun paiement']), ...payments(r.refunds).map(line('Remboursé'))]
    }
    case 'transfers': return [`${account(r.fromId)?.name} vers ${account(r.toId)?.name}, le ${day(r.date)}`, `Envoyé ${f(r.sent, account(r.fromId)?.currency)}, reçu ${f(r.received, account(r.toId)?.currency)}${r.fees ? `, frais ${f(r.fees, account(r.fromId)?.currency)}` : ''}`]
    case 'adjustments': return [`${account(r.accountId)?.name}, le ${day(r.date)} : ${f(r.amount, account(r.accountId)?.currency)}`]
    case 'debts': return [`${r.kind === 'tontine' ? 'Déjà cotisé' : 'Reste au départ'} ${f(r.amount, r.currency as Currency)}${r.share ? `, ${f(r.share, r.currency as Currency)} par échéance` : ''}`, ...(payments(r.payments) as DebtMove[]).map((p) => `${p.way === 'in' ? 'Reçu' : 'Versé'} ${f(p.amount, r.currency as Currency)} le ${day(p.date)}, ${account(p.accountId)?.name ?? 'compte inconnu'}`)]
    case 'accounts': return [`Solde d’ouverture ${f(r.opening, r.currency as Currency)} au ${day(r.openingDate)}`, ...(r.archived ? ['Compte archivé'] : [])]
  }
}
/** Réunir les paiements n'a de sens que si les deux versions en portent de différents sur la même fiche. */
function together(x: Entry, other: Record<string, unknown>): { payments: Payment[]; amount: number } | null {
  if (other.deletedAt || other.currency !== x.currency || other.kind !== x.kind || JSON.stringify(payments(other.refunds)) !== JSON.stringify(x.refunds ?? [])) return null
  const all = union(x.payments, payments(other.payments))
  // Un même paiement corrigé différemment des deux côtés ne se réunit pas : il faut choisir.
  if (payments(other.payments).some((p) => x.payments.some((q) => q.id === p.id && JSON.stringify(p) !== JSON.stringify(q)))) return null
  if (all.length === x.payments.length || all.length === payments(other.payments).length) return null
  return { payments: all, amount: Math.max(x.amount, Number(other.amount), sum(all.map((p) => p.amount))) }
}
const nameOf = (n: Disputable, x: Base) => { const y = x as { title?: string; name?: string; reason?: string; date?: string }; return y.title ?? y.name ?? y.reason ?? (n === 'transfers' ? `Virement du ${showDate(y.date!)}` : 'Fiche') }

export const disputes = (doc: Doc): OpenDispute[] => DISPUTABLE.flatMap((n) => (doc[n] as Base[]).filter((x) => x.dispute && !x.deletedAt).map((x): OpenDispute => {
  const both = n === 'entries' ? together(x as Entry, x.dispute!.other) : null, e = x as Entry
  return { collection: n, id: x.id, name: nameOf(n, x), mine: describe(doc, n, x as unknown as Record<string, unknown>), other: describe(doc, n, x.dispute!.other),
    both: both ? `Garder les ${both.payments.length} paiements${both.amount !== e.amount ? ` (montant porté à ${format(both.amount, e.currency)})` : ''}` : null }
}))

/** Applique le choix du foyer. La version non retenue reste dans l'historique de la fiche. */
export function settle(doc: Doc, n: Disputable, id: string, choice: Choice, clock: Clock): Doc {
  const x = (doc[n] as Base[]).find((r) => r.id === id)
  if (!x?.dispute) throw new InvalidError({ _: 'Ce désaccord a déjà été tranché.' })
  const { dispute, ...kept } = x, other = dispute.other
  const dropped = choice === 'other' ? fieldsOf(kept) : other
  let next = { ...doc, [n]: (doc[n] as Base[]).map((r) => (r.id === id ? kept : r)) } as Doc
  const write = (fields: Record<string, unknown>) => { next = save(next, n, { ...fields, id } as unknown as Draft<RecordOf<typeof n>>, clock) }
  if (choice === 'other') { if (other.deletedAt) next = remove(next, n, id, clock); else write(other) }
  if (choice === 'both') { const all = together(kept as Entry, other); if (!all) throw new InvalidError({ _: 'Ces deux versions ne peuvent pas être réunies.' }); write({ ...fieldsOf(kept), payments: all.payments, amount: all.amount }) }
  return { ...next, [n]: (next[n] as Base[]).map((r) => (r.id === id ? { ...r, updatedAt: clock.now, history: [...r.history, { at: clock.now, action: 'désaccord tranché', before: dropped }] } : r)) }
}
