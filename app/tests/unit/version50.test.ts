import { describe, expect, it } from 'vitest'
import { reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { applyList, applyPaid, readList } from '../../src/domain/pastelist'
import { lineOf, quickPay, quickView } from '../../src/domain/quick'
import { compare } from '../../src/domain/reunite'
import type { Doc } from '../../src/domain/types'
import { D, home } from './helpers'

const M = '2026-12', x = { month: M, currency: 'XOF' as const, date: '2026-12-28', accountId: 'courant' }
const read = (d: Doc, t: string) => readList(d, t, M, 'XOF')
const apply = (d: Doc, t: string) => { const r = read(d, t); return applyPaid(r.rows.length ? applyList(d, r.rows, x, D) : d, r.paid, x, D) }
const paid = (d: Doc) => Object.fromEntries(quickView(d, M, D.today).lines.filter((l) => l.paid).map((l) => [l.id, l.paid]))
const TEXT = 'Salaire Monsieur 310 000 reçu 310 000\nLoyer 81 000\nCourant : 31 000, payé 31 000\nNourriture 71 000 payé 52 500\nDivers : payé 7 300'

describe('Montants payés dans une liste collée', () => {
  it('sépare le prévu du payé', () => {
    const r = read(home(), TEXT)
    expect(r.unread).toEqual([])
    expect(r.rows.map((l) => [l.name.split(' ')[0], l.amount])).toEqual([['Salaire', 310_000], ['Logement', 81_000], ['Électricité', 31_000], ['Alimentation', 71_000]])
    expect(r.paid.map((l) => [l.line, l.amount, l.current])).toEqual([['salaire-mem-1', 310_000, 0], ['cat-electricite', 31_000, 0], ['cat-alimentation', 52_500, 0], ['cat-divers', 7_300, 0]])
  })
  it('ne rattache jamais un « payé » isolé au poste d’une autre ligne', () => {
    const r = read(home(), 'Loyer 81 000\npayé 5 000'); expect(r.paid).toEqual([]); expect(r.unread).toHaveLength(1)
  })
  it('collée deux fois, la liste n’ajoute rien', () => {
    const once = apply(home(), TEXT), again = read(once, TEXT)
    expect(paid(once)).toEqual({ 'cat-electricite': 31_000, 'cat-alimentation': 52_500 }); expect(quickView(once, M, D.today).outside).toEqual([{ categoryId: 'cat-divers', actual: 7_300 }]); checkDoc(structuredClone(once))
    expect([...again.rows, ...again.paid].filter((r) => r.current !== r.amount)).toEqual([]); expect(applyPaid(once, again.paid, x, D)).toBe(once)
    expect(quickView(once, M, D.today).lines.find((l) => l.id === 'cat-alimentation')!.settled).toBeUndefined()
  })
  it('complète une dépense déjà saisie au lieu de l’additionner', () => {
    const b = save(home(), 'budgets', reviseBudget(undefined, M, 'XOF', 0, [{ categoryId: 'cat-electricite', amount: 45_000 }]), D)
    const d = quickPay(b, lineOf(b, 'cat-electricite', M, D.today), { month: M, amount: 45_000, accountId: 'courant', date: D.today }, D)
    const next = apply(d, 'Courant 55 000 payé 55 000'), l = lineOf(next, 'cat-electricite', M, D.today)
    expect([l.planned, l.paid, l.left]).toEqual([55_000, 55_000, 0])
  })
  it('un mois à venir ne reçoit aucun paiement', () => { expect(() => applyPaid(home(), read(home(), TEXT).paid, { month: '2027-01', accountId: 'courant' }, D)).toThrow() })
  it('réunie ensuite au budget du foyer, elle n’est pas comptée deux fois', () => {
    const c = compare(apply(home(), TEXT), apply(home(), TEXT.replace('81 000', '80 000')))
    expect(c.candidates).toHaveLength(4); expect(c.candidates.every((k) => k.twin)).toBe(true)
  })
})
