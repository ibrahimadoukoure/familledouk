/** 8.1.1 : un salaire compté d'office à une mauvaise date de paie se corrige, sans toucher aux mois passés. */
import { describe, expect, it } from 'vitest'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { balance, live } from '../../src/domain/engine'
import { quickView } from '../../src/domain/quick'
import { plannedSum } from '../../src/domain/recurring'
import { autoPays, movePayday, receiveIncomes } from '../../src/domain/upkeep'
import type { Doc } from '../../src/domain/types'
import { at, D, home } from './helpers'

const J = at('2027-01-01'), M = '2027-01'
const rule = (start: string, auto = D.today) => save(home(), 'recurring', { id: 'sal', kind: 'revenu', title: 'Salaire', amount: 300_000, currency: 'XOF', categoryId: 'rev-1', memberId: 'mem-1', accountId: 'courant', method: 'Virement', frequency: 'mensuel', every: 1, unit: 'mois', start, nature: 'fixe', obligatory: false, skipped: [], archived: false, note: '', auto }, D)
const bal = (d: Doc, day: string) => balance(d, d.accounts.find((a) => a.id === 'courant')!, day)
const base = bal(home(), J.today)

describe('Date de paie réelle', () => {
  for (const [name, start, auto] of [['règle née ce mois-ci', '2027-01-01', D.today], ['règle plus ancienne', '2026-12-01', '2026-12-01']] as const) it(`${name} : le salaire attend sa vraie date, puis compte une seule fois`, () => {
    let d = receiveIncomes(rule(start, auto), J).doc; const before = live(d.entries).filter((e) => e.date < J.today), dec = quickView(d, '2026-12', J.today).salaries[0]?.planned
    const x = autoPays(d, J.today); expect(x).toHaveLength(1); const extra = before.length * 300_000
    d = movePayday(d, x[0]!.entry.id, '2027-01-28', J); checkDoc(d)
    expect(bal(d, J.today)).toBe(base + extra); expect(autoPays(d, J.today)).toEqual([]); expect(live(d.entries).filter((e) => e.date < J.today)).toEqual(before)
    expect(quickView(d, M, J.today)).toMatchObject({ received: 0, awaited: 300_000 }); expect(quickView(d, '2026-12', J.today).salaries[0]?.planned).toBe(dec)
    expect(receiveIncomes(d, J).notes).toEqual([]); expect(receiveIncomes(d, at('2027-01-27')).notes).toEqual([])
    const k = at('2027-01-28'), paid = receiveIncomes(d, k).doc; expect(bal(paid, k.today)).toBe(base + extra + 300_000); expect(receiveIncomes(paid, k).notes).toEqual([])
    const f = at('2027-02-28'); expect(receiveIncomes(paid, f).notes).toHaveLength(1); expect(live(d.recurring).filter((r) => !r.archived).reduce((n, r) => n + plannedSum(r, '2027-02-01', '2027-02-28'), 0)).toBe(300_000)
  })
  it('une date déjà passée déplace la paie sans la perdre ; un autre mois est refusé', () => {
    const k = at('2027-01-05'), d = receiveIncomes(rule('2027-01-01'), k).doc, id = autoPays(d, k.today)[0]!.entry.id, m = movePayday(d, id, '2027-01-03', k); checkDoc(m)
    expect(bal(m, '2027-01-02')).toBe(base); expect(bal(m, k.today)).toBe(base + 300_000); expect(receiveIncomes(m, k).notes).toEqual([]); expect(movePayday(d, id, '2027-01-01', k)).toBe(d)
    for (const bad of ['2026-12-31', '2027-02-01', '']) expect(() => movePayday(d, id, bad, k)).toThrow()
  })
})
