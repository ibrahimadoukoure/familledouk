import { describe, expect, it } from 'vitest'
import { findBudget, reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { readList } from '../../src/domain/pastelist'
import { changePlan, planOf } from '../../src/domain/plan'
import { closeMonth, closureView } from '../../src/domain/pots'
import { lineOf, quickPay, quickReal, setUnused } from '../../src/domain/quick'
import { unspent, unspentMonths } from '../../src/domain/unspent'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home, recurring } from './helpers'

const M = '2026-12', T = D.today, JAN = at('2027-01-10')
const plan = (d: Doc, lines: [string, number][], month = M) => save(d, 'budgets', reviseBudget(undefined, month, 'XOF', 900_000, lines.map(([categoryId, amount]) => ({ categoryId, amount }))), D)
const at0 = { month: M, accountId: 'courant', date: T }

describe('Coin « Non utilisé »', () => {
  const base = () => plan(home(), [['cat-menage', 60_000], ['cat-loisirs', 20_000], ['cat-alimentation', 100_000], ['cat-logement', 150_000]])
  it('additionne les postes cochés et les postes terminés, sans compter ce qui est encore disponible', () => {
    let d = setUnused(base(), 'cat-menage', M, true, D)
    d = quickReal(d, lineOf(d, 'cat-loisirs', M, T), { ...at0, amount: 12_000, total: true, final: true }, D)
    d = quickPay(d, lineOf(d, 'cat-alimentation', M, T), { ...at0, amount: 30_000 }, D)
    const u = unspent(d, M, T)
    expect(u.items.map((i) => [i.categoryId, i.left, i.how])).toEqual([['cat-menage', 60_000, 'non utilisée'], ['cat-loisirs', 8_000, 'terminé']]); expect(u.total).toBe(68_000); expect(u.check).toEqual([])
  })
  it('mois terminé : tous les restes, sauf une charge fixe jamais payée, signalée à part', () => {
    const d = quickPay(base(), lineOf(base(), 'cat-alimentation', M, T), { ...at0, amount: 30_000 }, D), u = unspent(d, M, JAN.today)
    expect(u.items.map((i) => i.categoryId)).toEqual(['cat-alimentation']); expect(u.total).toBe(70_000)
    expect(u.check.map((c) => c.categoryId).sort()).toEqual(['cat-logement', 'cat-loisirs', 'cat-menage'])
    // Même somme que la clôture proposée : un seul calcul pour les deux écrans.
    expect(closureView(d, M, JAN.today).rests.filter((r) => !r.keep).reduce((n, r) => n + r.left, 0)).toBe(u.total)
  })
  it('un mois passé peut encore être coché ; ses montants restent figés', () => {
    const d = setUnused(base(), 'cat-menage', M, true, JAN); expect(unspent(d, M, JAN.today).total).toBe(160_000 - 0)
    expect(() => save(d, 'budgets', { ...findBudget(d, M, 'XOF')!, income: { initial: 1, revised: 1 } }, JAN)).toThrow()
  })
  it('après la clôture, le mois garde son total et ce qui est entré dans la Cagnotte', () => {
    const off = setUnused(base(), 'cat-menage', M, true, D), done = closeMonth(off, { month: M, fromId: 'courant', amount: 60_000, released: ['cat-menage'] }, D)
    expect(unspent(done, M, T)).toMatchObject({ total: 60_000, pot: 60_000 }); expect(unspentMonths(done, JAN.today)).toHaveLength(1); expect(unspentMonths(home(), T)).toEqual([])
  })
})

describe('Changer un montant prévu', () => {
  it('enveloppe, charge récurrente et mois suivants préparés changent ensemble ; le passé et les paiements restent', () => {
    let d = save(home(), 'recurring', recurring({ id: 'r', title: 'Cours', amount: 45_000, categoryId: 'cat-education', start: '2026-11-28' }), D)
    d = plan(plan(d, [['cat-education', 45_000]]), [['cat-education', 45_000]], '2027-01')
    const rows = planOf(d, lineOf(d, 'cat-education', M, T), T); expect(rows).toHaveLength(1)
    const out = changePlan(d, [{ ...rows[0]!, amount: 51_000 }], M, D); checkDoc(structuredClone(out))
    for (const m of [M, '2027-01']) expect(findBudget(out, m, 'XOF')!.lines.find((l) => l.categoryId === 'cat-education')!.revised).toBe(51_000)
    expect(out.recurring[0]).toMatchObject({ amount: 51_000, former: [{ until: '2026-12-01', amount: 45_000 }] })
    expect(lineOf(out, 'cat-education', M, T)).toMatchObject({ planned: 51_000 }); expect(changePlan(d, rows, M, D)).toBe(d); expect(() => changePlan(d, [{ ...rows[0]!, amount: 1 }], '2026-11', D)).toThrow('figé')
  })
  it('plusieurs charges dans le poste : chacune a son montant, l’enveloppe suit', () => {
    let d = save(home(), 'recurring', recurring({ id: 'a', title: 'Cours', amount: 45_000, categoryId: 'cat-education' }), D)
    d = plan(save(d, 'recurring', recurring({ id: 'b', title: 'Cantine', amount: 10_000, categoryId: 'cat-education' }), D), [['cat-education', 55_000]])
    d = save(d, 'entries', entry({ id: 'due', title: 'Cours', amount: 45_000, categoryId: 'cat-education', recurringId: 'a', occurrence: '2026-12-28', date: '2026-12-28' }), D)
    const rows = planOf(d, lineOf(d, 'cat-education', M, T), T); expect(rows.map((r) => r.name)).toEqual(['Cours', 'Cantine', 'Éducation'])
    const out = changePlan(d, rows.map((r) => (r.key === 'c-a' ? { ...r, amount: 52_000 } : r)), M, D)
    expect(lineOf(out, 'cat-education', M, T).planned).toBe(62_000); expect(out.entries[0]!.amount).toBe(52_000)
  })
  it('« 35 mil » se lit 35 000', () => { for (const t of ['Loisirs 35 mil', 'Loisirs : 35 mille', 'Loisirs 35k', 'Loisirs 35 000']) expect(readList(home(), t, M, 'XOF').rows[0]).toMatchObject({ amount: 35_000 }) })
})
