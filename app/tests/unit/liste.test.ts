import { describe, expect, it } from 'vitest'
import { reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { applyList, readList } from '../../src/domain/pastelist'
import { awaitingClosure, closeMonth, coverage, startAutoSave } from '../../src/domain/pots'
import { beyondPlan, lineOf, quickExtra, quickPay, quickView } from '../../src/domain/quick'
import type { Doc } from '../../src/domain/types'
import { at, D, home, recurring } from './helpers'

const M = '2026-12', x = { month: M, currency: 'XOF' as const, date: '2026-12-28', accountId: 'courant' }
const budget = (d: Doc, lines: [string, number][], month = M, income = 0) => save(d, 'budgets', reviseBudget(undefined, month, 'XOF', income, lines.map(([categoryId, amount]) => ({ categoryId, amount }))), D)
const got = (d: Doc, month = M) => Object.fromEntries(d.budgets.find((b) => b.month === month)!.lines.map((l) => [l.categoryId, l.revised]))
const TEXT = 'Salaire Monsieur : 310 000\nsalaire de madame 290.000 FCFA\n3. loyer 81 000, courant 31 000, internet 11 000, eau 12 000, nourriture 71 000 et santé 41 000 FCFA.'

describe('Liste collée', () => {
  it('reconnaît salaires et postes, sans prendre un numéro de liste pour un montant', () => {
    const r = readList(home(), TEXT, M, 'XOF')
    expect(r.unread).toEqual([])
    expect(r.rows.map((l) => [l.memberId ?? l.categoryId, l.amount])).toEqual([['mem-1', 310_000], ['mem-2', 290_000], ['cat-logement', 81_000], ['cat-electricite', 31_000], ['cat-internet', 11_000], ['cat-eau', 12_000], ['cat-alimentation', 71_000], ['cat-sante', 41_000]])
  })
  it('signale ce qu’elle ne comprend pas au lieu de deviner', () => {
    const r = readList(home(), 'xqzwk 5 000, salaire 300 000', M, 'XOF'); expect(r.rows).toEqual([]); expect(r.unread).toHaveLength(2)
  })
  it('montre le montant déjà enregistré et ne touche ni aux autres postes ni aux lignes écartées', () => {
    const d = budget(home(), [['cat-logement', 90_000], ['cat-loisirs', 25_000], ['cat-eau', 9_000]]), r = readList(d, 'loyer 81 000, eau 12 000', M, 'XOF')
    expect(r.rows.map((l) => l.current)).toEqual([90_000, 9_000])
    const next = applyList(d, r.rows.filter((l) => l.categoryId === 'cat-eau'), x, D)
    expect(got(next)).toEqual({ 'cat-logement': 90_000, 'cat-loisirs': 25_000, 'cat-eau': 12_000 }); checkDoc(structuredClone(next))
  })
  it('crée le budget et les salaires sur un foyer neuf, repris le mois suivant', () => {
    const next = applyList(home(), readList(home(), TEXT, M, 'XOF').rows, x, D), v = quickView(next, '2027-01', D.today)
    expect(v).toMatchObject({ planned: 247_000, income: 600_000, forecast: 353_000 }); expect(v.salaries.map((l) => l.planned)).toEqual([310_000, 290_000]); checkDoc(structuredClone(next))
  })
  it('change un salaire à partir du mois en cours, et les mois déjà préparés suivent', () => {
    let d = save(home(), 'recurring', recurring({ id: 'sal', kind: 'revenu', title: 'Salaire Madame', amount: 300_000, categoryId: 'rev-1', memberId: 'mem-2', start: '2026-10-28' }), D)
    d = budget(budget(d, [['cat-eau', 9_000]], M, 300_000), [['cat-eau', 9_000]], '2027-01', 300_000)
    const next = applyList(d, readList(d, 'salaire madame 280 000, eau 12 000', M, 'XOF').rows, x, D)
    expect(next.recurring).toHaveLength(1); expect(next.recurring[0]).toMatchObject({ amount: 280_000, former: [{ until: '2026-12-01', amount: 300_000 }] })
    expect(next.budgets.map((b) => [b.income.revised, got(next, b.month)['cat-eau']])).toEqual([[280_000, 12_000], [280_000, 12_000]])
  })
  it('refuse un nouveau salaire sans compte', () => { expect(() => applyList(home(), readList(home(), 'salaire madame 280 000', M, 'XOF').rows, { ...x, accountId: '' }, D)).toThrow() })
})

describe('Total non prévu, dépassements compris', () => {
  const pay = (d: Doc, id: string, amount: number) => quickPay(d, lineOf(d, id, M, D.today), { month: M, amount, accountId: 'courant', date: D.today }, D)
  const extra = (d: Doc, categoryId: string, amount: number) => quickExtra(d, { month: M, amount, accountId: 'courant', date: D.today, categoryId, reason: 'Imprévu' }, D)
  const total = (d: Doc) => { const b = beyondPlan(d, quickView(d, M, D.today)); return [b.excess, b.extra, b.total] }
  it('additionne dépassement et non prévu', () => { expect(total(extra(pay(budget(home(), [['cat-eau', 10_000], ['cat-loisirs', 20_000]]), 'cat-eau', 14_000), 'cat-imprevus', 5_000))).toEqual([4_000, 5_000, 9_000]) })
  it('ne compte pas deux fois une dépense non prévue qui fait déborder son poste', () => {
    const d = pay(budget(home(), [['cat-eau', 10_000]]), 'cat-eau', 8_000)
    expect(total(extra(d, 'cat-eau', 5_000))).toEqual([0, 5_000, 5_000]); expect(total(extra(pay(d, 'cat-eau', 6_000), 'cat-eau', 5_000))).toEqual([4_000, 5_000, 9_000])
  })
})

describe('Fin de mois et salaire qui paie les dépenses', () => {
  const lived = () => { const d = budget(home(), [['cat-alimentation', 100_000]]); return quickPay(d, lineOf(d, 'cat-alimentation', M, D.today), { month: M, amount: 70_000, accountId: 'courant', date: D.today }, D) }
  it('propose le reste du mois passé, puis plus rien une fois clôturé', () => {
    const d = lived(), jan = at('2027-01-03'); expect(awaitingClosure(d, M, jan.today)).toBe(30_000)
    expect(awaitingClosure(closeMonth(d, { month: M, fromId: 'courant', amount: 30_000, released: ['cat-alimentation'] }, jan), M, jan.today)).toBe(0)
  })
  it('n’invente rien pour un mois sans dépense ou sans budget', () => { expect(awaitingClosure(budget(home(), [['cat-eau', 5_000]]), M, '2027-01-03')).toBe(0); expect(awaitingClosure(home(), M, '2027-01-03')).toBe(0) })
  it('compare les dépenses au seul salaire de Madame, avant comme après réception', () => {
    const d = applyList(home(), readList(home(), TEXT, M, 'XOF').rows, x, D), saved = startAutoSave(d, 'mem-1', '', D)
    expect(coverage(d, M, D.today)).toBeNull(); expect(coverage(saved, M, D.today)).toEqual({ funds: 290_000, needs: 247_000, left: 43_000 })
    const him = quickView(saved, M, D.today).salaries[0]!, paid = quickPay(saved, him, { month: M, amount: 310_000, accountId: 'courant', date: D.today }, D)
    expect(coverage(paid, M, D.today)).toEqual({ funds: 290_000, needs: 247_000, left: 43_000 })
  })
})
