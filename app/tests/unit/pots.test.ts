import { describe, expect, it } from 'vitest'
import { proposeBudget, reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { balance, live } from '../../src/domain/engine'
import { merge } from '../../src/domain/merge'
import { CAGNOTTE, closeMonth, closureView, reopenMonth, SAVINGS, startAutoSave, syncSavings } from '../../src/domain/pots'
import { quickPay, quickView } from '../../src/domain/quick'
import type { Doc } from '../../src/domain/types'
import { D, home } from './helpers'

const bal = (d: Doc, id: string) => balance(d, d.accounts.find((a) => a.id === id)!, D.today)
const budget = () => save(home(), 'budgets', reviseBudget(undefined, '2026-12', 'XOF', 1_250_000, [
  { categoryId: 'cat-logement', amount: 100_000 }, { categoryId: 'cat-sante', amount: 65_000 }, { categoryId: 'cat-alimentation', amount: 100_000 }]), D)
const line = (d: Doc, id: string) => quickView(d, '2026-12', D.today).lines.find((l) => l.categoryId === id)!
const spend = (d: Doc, id: string, amount: number) => quickPay(d, line(d, id), { month: '2026-12', amount, accountId: 'courant', date: D.today }, D)
const salary = (d: Doc, member: string, amount: number) => save(d, 'entries', { kind: 'revenu', title: 'Salaire', amount, currency: 'XOF', categoryId: 'rev-1', memberId: member,
  date: D.today, nature: 'fixe', obligatory: false, unplanned: false, note: '', payments: [{ id: 'p-' + member, date: D.today, accountId: 'courant', amount, accountAmount: amount, method: 'Virement' }] }, D)

describe('Salaire en épargne', () => {
  it('vire une seule fois le salaire choisi, et le retire avec lui', () => {
    let d = startAutoSave(salary(salary(budget(), 'mem-1', 650_000), 'mem-2', 600_000), 'mem-1', '', D)
    expect(bal(d, SAVINGS)).toBe(650_000)
    expect(bal(d, 'courant')).toBe(1_100_000)
    expect(syncSavings(d, D)).toBe(d)
    const e = d.entries.find((x) => x.memberId === 'mem-1')!
    d = syncSavings(save(d, 'entries', { ...e, payments: [] }, D), D)
    expect(bal(d, SAVINGS)).toBe(0)
    d = syncSavings(save(d, 'entries', { ...d.entries.find((x) => x.id === e.id)!, payments: e.payments }, D), D)
    expect(bal(d, SAVINGS)).toBe(650_000)
    checkDoc(d)
  })
})
describe('Clôture du mois', () => {
  it('met les restes dans la Cagnotte, dépassements déduits, sans la charge fixe impayée', () => {
    let d = spend(budget(), 'cat-alimentation', 130_000)
    const c = closureView(d, '2026-12', D.today)
    expect(c.rests.map((r) => [r.id, r.keep])).toEqual([['cat-logement', true], ['cat-sante', false]])
    expect(c.over).toBe(30_000)
    d = closeMonth(d, { month: '2026-12', fromId: 'courant', amount: 35_000, released: ['cat-sante'] }, D)
    expect(bal(d, CAGNOTTE)).toBe(35_000)
    expect(bal(d, 'epargne')).toBe(100_000)
    // 1 250 000 − 130 000 payés − 100 000 de loyer restant − 35 000 mis de côté
    expect(quickView(d, '2026-12', D.today).forecast).toBe(985_000)
    expect(proposeBudget(d, '2027-01', 'XOF', true).lines.find((l) => l.categoryId === 'cat-sante')!.amount).toBe(65_000)
    expect(() => closeMonth(d, { month: '2026-12', fromId: 'courant', amount: 1, released: [] }, D)).toThrow('déjà clôturé')
    d = reopenMonth(d, '2026-12', D)
    expect(bal(d, CAGNOTTE)).toBe(0)
    d = closeMonth(d, { month: '2026-12', fromId: 'courant', amount: 20_000, released: [] }, D)
    expect(bal(d, CAGNOTTE)).toBe(20_000)
    checkDoc(d)
  })
  it('refuse plus que le disponible et ne compte qu’une fois la même clôture faite sur deux appareils', () => {
    const base = budget(), x = { month: '2026-12', fromId: 'courant', released: ['cat-sante'] }
    expect(() => closeMonth(base, { ...x, amount: 9_000_000 }, D)).toThrow('assez')
    const m = merge(base, closeMonth(base, { ...x, amount: 65_000 }, D), closeMonth(base, { ...x, amount: 65_000 }, D), D.now)
    expect(live(m.doc.transfers)).toHaveLength(1)
    expect(bal(m.doc, CAGNOTTE)).toBe(65_000)
  })
})
