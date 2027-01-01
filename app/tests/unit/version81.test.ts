/** 8.1 : l'argent prévu et non utilisé (Cagnotte) est à part, jamais dans l'épargne. */
import { describe, expect, it } from 'vitest'
import { canAfford } from '../../src/domain/afford'
import { reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { monthView, savingFlows } from '../../src/domain/engine'
import { pilot } from '../../src/domain/pilot'
import { CAGNOTTE, closeMonth } from '../../src/domain/pots'
import { monthReport } from '../../src/domain/report'
import { pocketsOf, savingsView, unusedHeld, wealth } from '../../src/domain/savings'
import { savingsMonth, setSavingPlan, spendSavings, withdrawals } from '../../src/domain/withdrawals'
import type { Doc } from '../../src/domain/types'
import { at, D, home } from './helpers'

const M = '2026-12', N = '2027-01', T = D.today, J = at('2027-01-02'), K = J.today
const before = () => setSavingPlan(save(home(), 'budgets', reviseBudget(undefined, M, 'XOF', 900_000, [{ categoryId: 'cat-sante', amount: 65_000 }]), D), M, { goal: 50_000, planned: 50_000 }, D)
const closed = (d = before()) => closeMonth(d, { month: M, fromId: 'courant', amount: 65_000, released: ['cat-sante'] }, D)
const move = (d: Doc, fromId: string, toId: string, sent: number) => save(d, 'transfers', { fromId, toId, date: K, sent, fees: 0, received: sent, rateSource: '', note: '' }, J)
const use = (d: Doc, amount: number) => spendSavings(d, { op: 'u', fromId: CAGNOTTE, toId: 'courant', amount, fees: 0, date: K, reason: 'Médicaments', categoryId: 'cat-sante', destination: 'Pharmacie', note: '', rebuild: false, rebuildBy: '' }, { title: 'Pharmacie', memberId: 'mem-commun', unplanned: false }, J)

describe('Épargne et non utilisé, séparés', () => {
  it('la clôture ne change ni l’épargne, ni son objectif, ni le patrimoine', () => {
    const a = before(), d = closed(a), s0 = savingsMonth(a, M, T), s = savingsMonth(d, M, T)
    expect(s).toEqual(s0); expect(s.deposits).toBe(0); expect(s.rate).toBe(0)
    expect(savingsView(d, M, T).total.total).toBe(savingsView(a, M, T).total.total); expect(pocketsOf(d).some((x) => x.id === CAGNOTTE)).toBe(false)
    expect(unusedHeld(a, T).total).toBe(0); expect(unusedHeld(d, T).total).toBe(65_000); expect(pilot(d, M, T)).toMatchObject({ unusedStart: 0, unused: 65_000 })
    expect(savingFlows(d)).toHaveLength(savingFlows(a).length); expect(wealth(d, T).total).toBe(wealth(a, T).total)
    const v = monthView(d, M, T); expect([v.unused.total, v.savings.total]).toEqual([65_000, s.closing]); checkDoc(d)
  })
  it('passer le non utilisé à l’épargne est un versement, l’inverse un retrait', () => {
    const d = move(closed(), CAGNOTTE, 'epargne', 50_000), s = savingsMonth(d, N, K)
    expect(s).toMatchObject({ deposits: 50_000, net: 50_000, rate: 100, left: 0 }); expect(unusedHeld(d, K).total).toBe(15_000); expect(savingFlows(d).at(-1)!.amount).toBe(50_000)
    const back = move(d, 'epargne', CAGNOTTE, 20_000); expect(savingsMonth(back, N, K)).toMatchObject({ deposits: 50_000, withdrawn: 20_000 }); expect(unusedHeld(back, K).total).toBe(35_000)
    expect(() => move(d, CAGNOTTE, 'epargne', 15_001)).toThrow()
  })
  it('une dépense payée par le non utilisé ne touche pas l’épargne', () => {
    const a = closed(), d = use(a, 25_000), s = savingsMonth(d, N, K)
    expect(s).toMatchObject({ withdrawn: 0, spent: 0, list: [] }); expect(s.closing).toBe(savingsMonth(a, N, K).closing); expect(unusedHeld(d, K).total).toBe(40_000)
    expect(withdrawals(d)).toMatchObject([{ unused: true, amount: 25_000, spent: 25_000 }]); expect(d.entries.find((e) => e.id === 'dep-u')!.source).toBe('report')
    expect(() => use(a, 65_001)).toThrow('dépasse')
  })
  it('le simulateur ne retire rien à l’épargne quand le non utilisé paie', () => {
    const x = canAfford(closed(), { amount: 10_000, date: K, accountId: CAGNOTTE }, K)!
    expect(x.account).toMatchObject({ unused: true, before: 65_000, after: 55_000 }); expect(x.saving.after).toBe(x.saving.balance); expect(x.saving.short).toBe(0)
  })
  it('un rapport gardé par une version précédente ne signale pas de fausse correction', () => {
    const d = closed(), r = monthReport(d, M, T); expect(r.drift).toEqual([]); expect(r.frozen!.figures).toMatchObject({ deposits: 0, unusedEnd: 65_000 })
    const old = (x: Doc): Doc => ({ ...x, reports: x.reports.map((y) => { const { unusedEnd: n, ...f } = y.figures; return { ...y, figures: { ...f, deposits: f.deposits! + n!, savingEnd: f.savingEnd! + n! } } }) })
    expect(monthReport(old(d), M, T).drift).toEqual([])
    const o = old(d), t = o.transfers[0]!; expect(monthReport({ ...o, transfers: [...o.transfers, { ...t, id: 'x', fromId: 'courant', toId: 'epargne', sent: 1_000, received: 1_000, released: undefined }] } as Doc, M, T).drift.map((x) => x.name)).toContain('Épargne à la fin')
  })
})
