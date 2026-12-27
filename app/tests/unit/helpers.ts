import { save, type Clock } from '../../src/domain/commands'
import { emptyDoc } from '../../src/domain/defaults'
import type { Doc, Draft, Entry, Recurring, Transfer } from '../../src/domain/types'

export const at = (today: string): Clock => ({ today, now: today + 'T12:00:00.000Z' })
export const D = at('2026-12-25')

/** Foyer fictif : courant 500 000, épargne 100 000, caisse 50 000, compte canadien 1 000,00 $. */
export function home(): Doc {
  let d = emptyDoc()
  const acc = (id: string, type: 'banque' | 'epargne' | 'especes', currency: 'XOF' | 'CAD', opening: number) =>
    (d = save(d, 'accounts', { id, name: id, type, currency, opening, openingDate: '2026-10-01', ownerId: 'mem-commun', archived: false }, D))
  acc('courant', 'banque', 'XOF', 500_000); acc('epargne', 'epargne', 'XOF', 100_000)
  acc('caisse', 'especes', 'XOF', 50_000); acc('canada', 'banque', 'CAD', 100_000)
  return d
}
export const entry = (o: Partial<Draft<Entry>>): Draft<Entry> => ({
  kind: 'depense', title: 'Test', amount: 10_000, currency: 'XOF', categoryId: 'cat-divers', memberId: 'mem-commun', date: '2026-12-10',
  nature: 'variable', obligatory: false, unplanned: false, payments: [], note: '', ...o,
})
export const pay = (amount: number, o: Partial<Entry['payments'][number]> = {}) =>
  ({ id: crypto.randomUUID(), date: '2026-12-10', accountId: 'courant', amount, accountAmount: amount, method: 'Virement', ...o })
export const recurring = (o: Partial<Draft<Recurring>>): Draft<Recurring> => ({
  kind: 'depense', title: 'Aide-ménagère', amount: 60_000, currency: 'XOF', categoryId: 'cat-menage', memberId: 'mem-commun', accountId: 'courant',
  method: 'Espèces', frequency: 'mensuel', every: 1, unit: 'mois', start: '2026-12-28', nature: 'fixe', obligatory: true, skipped: [], archived: false, note: '', ...o,
})
export const transfer = (o: Partial<Draft<Transfer>>): Draft<Transfer> => ({
  fromId: 'courant', toId: 'epargne', date: '2026-12-10', sent: 40_000, fees: 0, received: 40_000, rateSource: '', note: '', ...o,
})
