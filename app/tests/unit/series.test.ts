import { describe, expect, it } from 'vitest'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { demoDoc } from '../../src/domain/demo'
import { addDays } from '../../src/domain/dates'
import { monthView } from '../../src/domain/engine'
import { scenarios, treasurySeries } from '../../src/domain/series'
import { D, entry, home, pay, recurring } from './helpers'

describe('Courbe de trésorerie et simulations', () => {
  it('passe par le solde réel aujourd’hui et finit sur la fin de mois estimée', () => {
    let d = save(home(), 'rates', { date: '2026-12-01', xofPerCad: '410.25', source: 'Fictif' }, D)
    d = save(d, 'entries', entry({ payments: [pay(4_000)] }), D)
    d = save(d, 'entries', entry({ kind: 'revenu', categoryId: 'rev-1', amount: 90_000, date: '2026-12-30' }), D)
    d = save(d, 'recurring', recurring({}), D)
    const { points } = treasurySeries(d, '2026-12', D.today), v = monthView(d, '2026-12', D.today)
    expect(points).toHaveLength(31)
    expect(points.find((p) => p.date === D.today)!.value).toBe(v.treasury.total)
    expect(points.at(-1)!.value).toBe(v.projection!.total)
    expect(points.filter((p) => p.forecast)).toHaveLength(6)
    expect(points[0]!.value).toBe(960_250)
  })
  it('devise sans taux exclue et signalée', () => expect(treasurySeries(home(), '2026-12', D.today)).toMatchObject({ missing: ['CAD'] }))
  it('scénarios : dates déduites du versement, aucune valeur sans versement', () => {
    expect(scenarios(900_000, 100_000, '2026-12').map((s) => [s.monthly, s.months, s.end])).toEqual([[70_000, 13, '2028-01'], [100_000, 9, '2027-09'], [120_000, 8, '2027-08']])
    expect(scenarios(900_000, 0, '2026-12')).toEqual([])
  })
  it('données d’exemple valides et courbe exacte, quel que soit le jour', () => {
    for (let d = '2026-12-20'; d < '2027-03-05'; d = addDays(d, 4)) {
      const doc = checkDoc(demoDoc(d)), m = d.slice(0, 7)
      expect(treasurySeries(doc, m, d).points.at(-1)!.value).toBe(monthView(doc, m, d).projection!.total)
      expect(monthView(doc, m, d).treasury.total).toBeGreaterThan(0)
    }
  })
})
