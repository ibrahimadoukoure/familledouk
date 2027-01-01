/** 8.1.1 : un salaire compté d'office à une mauvaise date de paie se corrige, sans toucher aux mois passés. */
import { describe, expect, it } from 'vitest'
import { reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { merge } from '../../src/domain/merge'
import { balance, live } from '../../src/domain/engine'
import { quickView } from '../../src/domain/quick'
import { occurrences, plannedSum } from '../../src/domain/recurring'
import { autoPays, awaitsUpkeep, movePayday, receiveIncomes, upkeep } from '../../src/domain/upkeep'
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
  it('payé en fin de mois : le dernier jour de chaque mois, 28, 30 ou 31', () => {
    const d = receiveIncomes(rule('2027-01-01'), J).doc, m = movePayday(d, autoPays(d, J.today)[0]!.entry.id, '2027-01-31', J), r = live(m.recurring).find((x) => !x.archived)!
    expect(occurrences(r, '2027-01-01', '2027-04-30')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  })
  const old = (d: Doc): Doc => ({ ...d, settings: (({ paydayStart: _p, ...s }) => s)(d.settings) })
  const two = () => { const a = rule('2027-01-01'), r = a.recurring.find((x) => x.id === 'sal')!; return old(save(a, 'recurring', { ...r, id: 'sal2', memberId: 'mem-2', amount: 200_000 }, D)) }
  it('les deux salaires du 1er janvier passent seuls au 31, une seule fois', () => {
    const d = receiveIncomes(two(), J).doc; expect(bal(d, J.today)).toBe(base + 500_000); expect(awaitsUpkeep(d, J.today)).toBe(true)
    for (const from of [d, two()]) { // déjà comptés, ou pas encore
      const u = upkeep(from, J); checkDoc(u.doc); expect(bal(u.doc, J.today)).toBe(base); expect(u.notes.join()).toContain('fin de mois'); expect(u.doc.settings.paydayStart).toBe(true); expect(awaitsUpkeep(u.doc, J.today)).toBe(false); expect(upkeep(u.doc, J).doc).toEqual(u.doc)
      const k = at('2027-01-31'), z = upkeep(u.doc, k).doc; expect(bal(z, k.today)).toBe(base + 500_000); expect(upkeep(z, k).notes).toEqual([])
    }
    const m = merge(d, upkeep(d, J).doc, upkeep(d, J).doc, J.now).doc; checkDoc(m); expect(bal(m, J.today)).toBe(base); expect(live(m.recurring).filter((r) => r.kind === 'revenu' && !r.archived)).toHaveLength(2)
  })
  it('décembre clôturé, et un autre appareil en 8.1 qui écrit en même temps : le retrait tient', () => {
    const d = receiveIncomes(save(two(), 'budgets', { ...reviseBudget(undefined, '2026-12', 'XOF', 0, [{ categoryId: 'cat-sante', amount: 1_000 }]), closed: { released: [] } }, D), J).doc, fixed = upkeep(d, J).doc; expect(bal(fixed, J.today)).toBe(base)
    const other = save(d, 'entries', { kind: 'depense', title: 'Pain', amount: 500, currency: 'XOF', categoryId: 'cat-sante', memberId: 'mem-1', date: J.today, nature: 'variable', obligatory: false, unplanned: false, note: '', payments: [{ id: 'p', date: J.today, accountId: 'courant', amount: 500, accountAmount: 500, method: 'Espèces' }] }, J)
    for (const m of [merge(d, fixed, other, J.now).doc, merge(d, other, fixed, J.now).doc]) { checkDoc(m); expect(bal(upkeep(m, J).doc, J.today)).toBe(base - 500) }
  })
  it('ne touche ni un salaire saisi à la main, ni modifié, ni un budget neuf, ni un autre mois', () => {
    const hand = old(save(home(), 'entries', { kind: 'revenu', title: 'Salaire', amount: 300_000, currency: 'XOF', categoryId: 'rev-1', memberId: 'mem-1', date: '2027-01-01', nature: 'fixe', obligatory: false, unplanned: false, note: '', payments: [{ id: 'm', date: '2027-01-01', accountId: 'courant', amount: 300_000, accountAmount: 300_000, method: 'Virement' }] }, J))
    expect(upkeep(hand, J).doc).toBe(hand)
    const d = receiveIncomes(two(), J).doc, e = live(d.entries).find((x) => x.recurringId === 'sal')!, edited = save(d, 'entries', { ...e, note: 'Reçu' }, J)
    expect(bal(upkeep(edited, J).doc, J.today)).toBe(base + 300_000)
    const fresh = receiveIncomes(rule('2027-01-01'), J).doc; expect(awaitsUpkeep(fresh, J.today)).toBe(false); expect(awaitsUpkeep(d, '2027-02-01')).toBe(true); expect(bal(upkeep(d, at('2027-02-02')).doc, '2027-01-02')).toBe(base + 500_000)
  })
  it('une date déjà passée déplace la paie sans la perdre ; un autre mois est refusé', () => {
    const k = at('2027-01-05'), d = receiveIncomes(rule('2027-01-01'), k).doc, id = autoPays(d, k.today)[0]!.entry.id, m = movePayday(d, id, '2027-01-03', k); checkDoc(m)
    expect(bal(m, '2027-01-02')).toBe(base); expect(bal(m, k.today)).toBe(base + 300_000); expect(receiveIncomes(m, k).notes).toEqual([]); expect(movePayday(d, id, '2027-01-01', k)).toBe(d)
    for (const bad of ['2026-12-31', '2027-02-01', '']) expect(() => movePayday(d, id, bad, k)).toThrow()
  })
})
