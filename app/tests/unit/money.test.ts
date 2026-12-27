import { describe, expect, it } from 'vitest'
import { convert, effectiveRate, format, parseAmount, parseRate, readRate, toInput } from '../../src/domain/money'
import { canadaCategories } from '../../src/domain/defaults'
import { balance, consolidate, isStale, monthView, rateAt } from '../../src/domain/engine'
import { save, setSettings } from '../../src/domain/commands'
import { todayIn } from '../../src/domain/dates'
import type { Doc } from '../../src/domain/types'
import { D, entry, home, pay, transfer } from './helpers'

// Taux fictifs, choisis pour les tests.
const withRates = (d: Doc) => {
  d = save(d, 'rates', { date: '2026-11-15', xofPerCad: '400', source: 'Fictif A' }, D)
  return save(d, 'rates', { date: '2026-12-20', xofPerCad: '410.25', source: 'Fictif B' }, D)
}
describe('Montants exacts', () => {
  it('lit les saisies françaises et refuse l’ambigu', () => {
    expect(parseAmount('12 500', 'XOF')).toBe(12_500); expect(parseAmount('85,25', 'CAD')).toBe(8_525)
    expect(parseAmount('85.2', 'CAD')).toBe(8_520); expect(parseAmount('1450.55', 'CAD')).toBe(145_055)
    for (const [t, c] of [['12,5', 'XOF'], ['1.234', 'CAD'], ['abc', 'XOF'], ['', 'XOF'], ['1e5', 'XOF'], ['1,2,3', 'CAD']] as const) expect(parseAmount(t, c)).toBeNull()
  })
  it('aller-retour saisie/affichage sans perte', () => {
    for (const n of [0, 5, 99, 100, 145_055, -70]) expect(parseAmount(toInput(n, 'CAD'), 'CAD')).toBe(n)
    expect(format(-1_234_567, 'XOF')).toBe('−1\u202f234\u202f567\u00a0FCFA'); expect(format(145_055, 'CAD')).toBe('1\u202f450,55\u00a0$ CA')
  })
  it('convertit dans les deux sens, arrondi au plus proche', () => {
    expect(convert(10_000, 'CAD', 'XOF', '410.25')).toBe(41_025)
    expect(convert(41_025, 'XOF', 'CAD', '410.25')).toBe(10_000)
    expect(convert(1, 'CAD', 'XOF', '450')).toBe(5) // 4,5 → 5
    expect(convert(-1, 'CAD', 'XOF', '450')).toBe(-5)
    for (const c of [1, 99, 12_345, 999_999]) expect(Math.abs(convert(convert(c, 'CAD', 'XOF', '410.25'), 'XOF', 'CAD', '410.25') - c)).toBeLessThanOrEqual(1)
  })
  it('taux : validation et taux effectif', () => {
    expect(parseRate('410,25')).toBe('410.25'); expect(parseRate('0')).toBeNull(); expect(parseRate('-4')).toBeNull(); expect(parseRate('1.1234567')).toBeNull()
    expect(effectiveRate(41_025, 10_000)).toBe('410.25'); expect(effectiveRate(400, 100)).toBe('400'); expect(effectiveRate(0, 100)).toBeNull()
  })
})
describe('Multidevise', () => {
  it('changer la devise d’affichage n’altère aucune écriture', () => {
    let d = withRates(home())
    d = save(d, 'entries', entry({ currency: 'CAD', amount: 8_525, payments: [pay(8_525, { accountId: 'canada' })] }), D)
    const e = setSettings(d, { displayCurrency: 'CAD' })
    expect(JSON.stringify({ ...e, settings: 0 })).toBe(JSON.stringify({ ...d, settings: 0 }))
    expect(monthView(d, '2026-12', D.today).spent.total).toBe(34_974) // 85,25 × 410,25 = 34 973,8
    expect(monthView(e, '2026-12', D.today).spent.total).toBe(8_525)
  })
  it('taux manquant : montant montré à part, jamais supposé', () => {
    const v = monthView(home(), '2026-12', D.today)
    expect(v.treasury).toMatchObject({ total: 550_000, missing: [{ amount: 100_000, currency: 'CAD' }] })
  })
  it('taux périmé signalé, dernier taux connu à la date', () => {
    const d = withRates(home())
    expect(rateAt(d.rates, '2026-12-01')!.xofPerCad).toBe('400'); expect(rateAt(d.rates, '2026-11-01')).toBeUndefined()
    expect(isStale(rateAt(d.rates, '2026-12-25')!, '2026-12-25', 30)).toBe(false); expect(isStale(rateAt(d.rates, '2027-02-01')!, '2027-02-01', 30)).toBe(true)
  })
  it('valorisation historique ou à la date du rapport', () => {
    const items = [{ amount: 10_000, currency: 'CAD' as const, date: '2026-11-20' }]
    const d = withRates(home())
    expect(consolidate(d, items, D.today).total).toBe(41_025)
    expect(consolidate(setSettings(d, { valuation: 'historique' }), items, D.today).total).toBe(40_000)
  })
  it('change réel avec frais : deux comptes, pas de revenu, frais comptés une fois', () => {
    const d = save(home(), 'transfers', transfer({ toId: 'canada', sent: 200_000, fees: 5_000, received: 47_800, rateSource: 'Banque fictive', rateDate: '2026-12-10' }), D)
    const b = (id: string) => balance(d, d.accounts.find((a) => a.id === id)!, D.today)
    expect([b('courant'), b('canada')]).toEqual([295_000, 147_800])
    const v = monthView(d, '2026-12', D.today)
    expect([v.received.total, v.spent.total]).toEqual([0, 5_000])
    expect(effectiveRate(200_000, 47_800)).toBe('418.410042')
    expect(() => save(d, 'transfers', transfer({ received: 39_000 }), D)).toThrow('Même devise')
  })
  it('achat en CAD payé depuis un compte FCFA : chaque devise garde son montant', () => {
    const d = save(home(), 'entries', entry({ currency: 'CAD', amount: 5_000, payments: [pay(5_000, { accountAmount: 21_300 })] }), D)
    expect(balance(d, d.accounts[0]!, D.today)).toBe(478_700)
  })
  it('passage au Canada : réglage, catégories ajoutées, rien n’est perdu', () => {
    const d = home()
    const e = setSettings({ ...d, categories: [...d.categories, ...canadaCategories()] }, { country: 'CA', timezone: 'America/Toronto', displayCurrency: 'CAD' })
    expect(e.accounts).toBe(d.accounts); expect(e.categories.slice(0, d.categories.length)).toEqual(d.categories)
    const night = new Date('2027-01-01T01:30:00Z')
    expect(todayIn('America/Toronto', night)).toBe('2026-12-31'); expect(todayIn('Africa/Abidjan', night)).toBe('2027-01-01')
  })
})

describe('Taux copié d’un convertisseur', () => {
  it('accepte la valeur seule ou la ligne entière, arrondie à six décimales', () => {
    for (const t of ['427,11578489', '1,00 CAD = 427,11578489 XOF', '1 $ CA = 427,11578489 FCFA', '1 dollar canadien = 427.11578489 francs CFA']) expect(readRate(t)).toEqual({ rate: '427.115785' })
    expect(readRate('426,7')).toEqual({ rate: '426.7' }); expect(readRate('410')).toEqual({ rate: '410' }); expect(readRate('1,9999999')).toEqual({ rate: '2' })
  })
  it('signale un taux lu dans l’autre sens, sans le retourner', () => {
    for (const t of ['0,00234', '1 XOF = 0,00234 CAD', '1 FCFA = 0,0023 $ CA']) expect(readRate(t)).toEqual({ error: 'inverse' })
  })
  it('refuse le reste', () => { for (const t of ['', '0', '-4', 'abc', '100 CAD = 42 711 XOF', '1 EUR = 655,957 XOF', '1=2=3']) expect(readRate(t)).toEqual({ error: 'illisible' }) })
})
