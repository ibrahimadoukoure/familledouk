import { describe, expect, it } from 'vitest'
import { reviseBudget } from '../../src/domain/budget'
import { remove, save } from '../../src/domain/commands'
import { monthView, salaryView } from '../../src/domain/engine'
import { quickView } from '../../src/domain/quick'
import { nextDue, pending } from '../../src/domain/recurring'
import { receiveIncomes } from '../../src/domain/upkeep'
import type { Doc, Entry, Recurring } from '../../src/domain/types'
import { at, entry, home, pay, recurring } from './helpers'

const M = '2026-12', C = at('2026-12-28'), PAY = 480_000
const salary = (o: Partial<Recurring> = {}) => recurring({ kind: 'revenu', title: 'Salaire', amount: PAY, categoryId: 'rev-1', memberId: 'mem-2', start: '2026-12-01', auto: '2026-12-28', ...o })
const got = (o: Partial<Entry> = {}, amount = PAY) => entry({ kind: 'revenu', title: 'Salaire', amount, categoryId: 'rev-1', memberId: 'mem-2', payments: [pay(amount)], ...o })
const base = () => save(home(), 'budgets', reviseBudget(undefined, M, 'XOF', PAY, [{ categoryId: 'cat-loisirs', amount: 50_000 }]), C)
const open = (d: Doc) => pending(d, '2026-12-01', '2026-12-31').map((p) => p.date)
const both = (d: Doc) => { const v = quickView(d, M, C.today), m = monthView(d, M, C.today); return { received: v.received, forecast: v.forecast, projection: m.projection!.total } }

describe('Salaire reçu mais non rattaché à son échéance', () => {
  const alone = save(base(), 'entries', got(), C)
  it('n’est plus attendu une seconde fois, quel que soit le jour de paie', () => {
    expect(both(alone).forecast).toBe(PAY - 50_000)
    for (const start of ['2026-12-01', '2026-12-28', '2026-12-31']) {
      const d = save(alone, 'recurring', salary({ start }), C)
      expect(open(d)).toEqual([]); expect(both(d)).toEqual(both(alone)); expect(d.entries).toEqual(alone.entries)
      expect(salaryView(d, monthView(d, M, C.today), M, 'mem-2', C.today).planned).toEqual([])
    }
  })
  it('un revenu régulier archivé puis recréé ne redemande ni ne reçoit la même paie', () => {
    const one = save(base(), 'recurring', salary(), C), id = one.recurring[0]!.id, paid = save(one, 'entries', got({ recurringId: id, occurrence: '2026-12-01' }), C)
    const d = save(save(paid, 'recurring', { ...paid.recurring[0]!, archived: true }, C), 'recurring', salary({ start: '2026-12-31' }), C)
    expect(both(d)).toEqual(both(paid)); const end = at('2026-12-31'); expect(quickView(receiveIncomes(d, end).doc, M, end.today).received).toBe(PAY)
    expect(nextDue(d, d.recurring[1]!, C.today)).toBe('2027-01-31')
  })
  it('garde une vraie seconde paie, le mois suivant et l’autre personne', () => {
    const twice = save(alone, 'recurring', salary({ start: '2026-12-10', frequency: 'perso', every: 15, unit: 'jours' }), C)
    expect(open(twice)).toEqual(['2026-12-25']); expect(both(twice).forecast).toBe(PAY - 50_000 + PAY)
    const jobs = save(save(alone, 'recurring', salary(), C), 'recurring', salary({ title: 'Second emploi', start: '2026-12-20', amount: 400_000 }), C)
    expect(open(jobs)).toEqual(['2026-12-20'])
    expect(open(save(alone, 'recurring', salary({ memberId: 'mem-1' }), C))).toEqual(['2026-12-01'])
    expect(pending(save(alone, 'recurring', salary(), C), '2027-01-01', '2027-01-31')).toHaveLength(1)
  })
  it('une prime, un autre revenu ou une paie annulée laissent le salaire attendu', () => {
    const wait = save(base(), 'recurring', salary(), C)
    expect(open(save(wait, 'entries', got({}, 100_000), C))).toEqual(['2026-12-01'])
    expect(open(save(wait, 'entries', got({ categoryId: 'rev-9' }), C))).toEqual(['2026-12-01'])
    expect(open(save(wait, 'entries', got({}, 430_000), C))).toEqual([])
    const d = save(wait, 'entries', got(), C); expect(open(d)).toEqual([]); expect(open(remove(d, 'entries', d.entries[0]!.id, C))).toEqual(['2026-12-01'])
  })
  it('une paie rattachée n’efface pas l’échéance d’un second emploi', () => {
    const a = save(save(base(), 'recurring', salary(), C), 'recurring', salary({ title: 'Second emploi', start: '2026-12-20' }), C)
    expect(open(save(a, 'entries', got({ recurringId: a.recurring[0]!.id, occurrence: '2026-12-01' }), C))).toEqual(['2026-12-20'])
  })
})
