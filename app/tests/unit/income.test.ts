import { describe, expect, it } from 'vitest'
import { save } from '../../src/domain/commands'
import { breakdown, monthView, salaryView } from '../../src/domain/engine'
import { journal } from '../../src/domain/journal'
import { D, entry, home, pay, recurring, transfer } from './helpers'

describe('Salaires', () => {
  it('sépare reçu et attendu par personne, sans les mélanger', () => {
    let d = save(home(), 'recurring', recurring({ id: 's1', kind: 'revenu', categoryId: 'rev-1', memberId: 'mem-1', title: 'Salaire', amount: 650_000, start: '2026-12-28' }), D)
    d = save(d, 'entries', entry({ kind: 'revenu', categoryId: 'rev-1', memberId: 'mem-2', amount: 480_000, payments: [pay(300_000)] }), D)
    d = save(d, 'entries', entry({ kind: 'revenu', categoryId: 'rev-2', memberId: 'mem-2', amount: 50_000, payments: [pay(50_000)] }), D)
    const v = monthView(d, '2026-12', D.today), view = (m: string) => salaryView(d, v, '2026-12', m, D.today)
    expect([view('mem-1').received.total, view('mem-1').expected.total]).toEqual([0, 650_000])
    expect([view('mem-2').received.total, view('mem-2').expected.total]).toEqual([300_000, 180_000])
    expect(view('mem-1').recurring?.id).toBe('s1')
  })
})
describe('Des totaux aux opérations', () => {
  it('regroupe les sous-catégories et retrouve les opérations payées dans le mois', () => {
    let d = save(home(), 'entries', entry({ categoryId: 'cat-pharmacie', amount: 7_000, date: '2026-11-29', payments: [pay(7_000)] }), D)
    d = save(d, 'entries', entry({ categoryId: 'cat-sante', amount: 3_000, payments: [pay(3_000)] }), D)
    d = save(d, 'entries', entry({ categoryId: 'cat-sante', amount: 9_000 }), D)
    d = save(d, 'transfers', transfer({ fees: 500 }), D)
    expect(breakdown(d, '2026-12', 'depense', 'top', D.today).map((x) => [x.key, x.value.total])).toEqual([['cat-sante', 10_000], ['cat-frais', 500]])
    expect(journal(d, { categoryId: 'cat-sante', paidIn: '2026-12' }).map((r) => r.amount).sort()).toEqual([3_000, 7_000])
    expect(journal(d, { categoryId: 'cat-frais', paidIn: '2026-12' })).toHaveLength(1)
  })
})
