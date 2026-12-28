import { describe, expect, it } from 'vitest'
import { findBudget, proposeBudget, reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { merge } from '../../src/domain/merge'
import { awaitingClosure, awaitingOver, closeMonth, closureOf, reopenMonth } from '../../src/domain/pots'
import { lineOf, monthBalance, quickExtra, quickPay, quickView, setUnused } from '../../src/domain/quick'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home } from './helpers'

const M = '2026-12', T = D.today, JAN = at('2027-01-10')
const base = () => save(home(), 'budgets', reviseBudget(undefined, M, 'XOF', 900_000, [{ categoryId: 'cat-logement', amount: 150_000 }, { categoryId: 'cat-alimentation', amount: 100_000 }, { categoryId: 'cat-loisirs', amount: 50_000 }]), D)
const pay = (d: Doc, id: string, amount: number) => quickPay(d, lineOf(d, id, M, T), { month: M, amount, accountId: 'courant', date: T }, D)
const extra = (d: Doc, categoryId: string, amount: number) => quickExtra(d, { month: M, amount, accountId: 'courant', date: T, categoryId, reason: 'Imprévu fictif' }, D)
const of = (d: Doc, today = T) => monthBalance(d, quickView(d, M, today))

describe('Bilan du mois face au budget total', () => {
  it('déduit une dépense non prévue du budget total, une seule fois', () => {
    const d = extra(pay(pay(base(), 'cat-logement', 150_000), 'cat-alimentation', 80_000), 'cat-reparations', 30_000)
    expect(of(d)).toMatchObject({ budget: 300_000, planned: 230_000, extra: 30_000, spent: 260_000, left: 40_000 })
  })
  it('compte une fois un imprévu rangé dans une enveloppe, et un dépassement', () => {
    const d = extra(pay(base(), 'cat-alimentation', 90_000), 'cat-alimentation', 25_000), b = of(d)
    expect([b.planned, b.extra, b.left]).toEqual([90_000, 25_000, 185_000]); expect(b.budget - b.planned - b.extra).toBe(b.left)
    const over = of(pay(pay(base(), 'cat-alimentation', 100_000), 'cat-alimentation', 15_000)); expect([over.planned, over.extra, over.left]).toEqual([100_000, 15_000, 185_000])
  })
  it('annonce ce qui reste à régler sans le retirer du reste', () => {
    const fixed = (d: Doc) => quickView(d, M, T).lines.filter((l) => l.fixed && !l.paid).reduce((n, l) => n + l.planned, 0)
    expect(of(base())).toMatchObject({ left: 300_000, awaited: fixed(base()) }); const d = pay(base(), 'cat-logement', 150_000); expect(of(d).awaited).toBe(fixed(d))
    // Une facture plus lourde que son enveloppe n'est comptée qu'une fois.
    expect(of(save(d, 'entries', entry({ categoryId: 'cat-alimentation', amount: 130_000, due: '2026-12-30' }), D)).awaited).toBe(fixed(d) + 130_000)
  })
})
describe('Clôture d’un mois dépassé', () => {
  const over = () => extra(pay(pay(base(), 'cat-logement', 150_000), 'cat-alimentation', 80_000), 'cat-reparations', 120_000)
  it('se clôture sans versement, garde son bilan, se rouvre', () => {
    const d = over(); expect(of(d).left).toBe(-50_000); expect(awaitingOver(d, M, JAN.today)).toBe(50_000); expect(awaitingClosure(d, M, JAN.today)).toBe(0)
    const c = closeMonth(d, { month: M, fromId: '', amount: 0, released: ['cat-alimentation', 'cat-loisirs'] }, JAN)
    expect(closureOf(c, M)).toEqual({ received: 0, released: ['cat-alimentation', 'cat-loisirs'] }); expect(c.transfers).toEqual(d.transfers); expect(of(c, JAN.today)).toMatchObject({ left: -50_000 }); expect(awaitingOver(c, M, JAN.today)).toBe(0)
    expect(checkDoc(JSON.parse(JSON.stringify(c)))).toEqual(c)
    expect(() => closeMonth(c, { month: M, fromId: 'courant', amount: 10, released: [] }, JAN)).toThrow('déjà clôturé'); expect(() => setUnused(c, 'cat-loisirs', M, true, JAN)).toThrow('clôturé')
    const r = reopenMonth(c, M, JAN); expect(closureOf(r, M)).toBeUndefined(); expect(findBudget(r, M, 'XOF')!.lines).toEqual(findBudget(d, M, 'XOF')!.lines)
  })
  it('un reste consommé par le dépassement n’est pas reporté au mois suivant', () => {
    const c = closeMonth(over(), { month: M, fromId: '', amount: 0, released: ['cat-alimentation', 'cat-loisirs'] }, JAN), next = (d: Doc) => proposeBudget(d, '2027-01', 'XOF', true).lines.find((l) => l.categoryId === 'cat-loisirs')!.amount
    expect(next(over())).toBe(100_000); expect(next(c)).toBe(50_000)
  })
  it('une dépense saisie ailleurs pendant la clôture est gardée et entre dans le bilan', () => {
    const d = over(), m = merge(d, closeMonth(d, { month: M, fromId: '', amount: 0, released: [] }, D), extra(d, 'cat-reparations', 5_000), D.now).doc
    expect(closureOf(m, M)).toBeDefined(); expect(of(m).left).toBe(-55_000)
  })
  it('refuse un montant négatif et un mois sans budget', () => {
    expect(() => closeMonth(over(), { month: M, fromId: 'courant', amount: -1, released: [] }, D)).toThrow()
    expect(() => closeMonth(home(), { month: M, fromId: '', amount: 0, released: [] }, D)).toThrow('pas de budget')
  })
})
