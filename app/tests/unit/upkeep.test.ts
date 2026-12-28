import { describe, expect, it } from 'vitest'
import { checkDoc } from '../../src/domain/check'
import { save, setSettings } from '../../src/domain/commands'
import { reviseBudget } from '../../src/domain/budget'
import { balance } from '../../src/domain/engine'
import { merge } from '../../src/domain/merge'
import { quickUndo, quickView } from '../../src/domain/quick'
import { addNames, awaitsNames, awaitsUpkeep, dueIncomes, receiveIncomes, upkeep } from '../../src/domain/upkeep'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home, pay, recurring } from './helpers'

const salary = (o = {}) => recurring({ id: 'sal', kind: 'revenu', title: 'Salaire Monsieur DOUKOURE', amount: 500_000, categoryId: 'rev-1', memberId: 'mem-1', start: '2026-12-26', obligatory: false, ...o })
const withPay = (o = {}) => save(home(), 'recurring', salary(o), D)
const got = (d: Doc) => d.entries.filter((e) => !e.deletedAt && e.recurringId === 'sal').map((e) => e.occurrence)
const bank = (d: Doc, day: string) => balance(d, d.accounts.find((a) => a.id === 'courant')!, day)

describe('Salaires reconduits chaque mois', () => {
  it('sont attendus tous les mois au même montant, sans ressaisie, jusqu’à un changement', () => {
    const d = withPay()
    for (const m of ['2026-12', '2027-01', '2027-02', '2027-12']) expect(quickView(d, m, D.today).salaries.map((l) => [l.name, l.left])).toEqual([['Monsieur DOUKOURE', 500_000]])
  })
  it('entrent dans le reste prévu même si le budget ne les avait pas, sans double compte une fois reçus', () => {
    const d = save(withPay({ auto: '2026-12-25' }), 'budgets', reviseBudget(undefined, '2026-12', 'XOF', 0, [{ categoryId: 'cat-alimentation', amount: 100_000 }]), D)
    expect(quickView(d, '2027-01', '2027-01-02')).toMatchObject({ income: 500_000, forecast: 400_000, received: 0 })
    const r = receiveIncomes(d, at('2027-01-26')).doc
    expect(quickView(r, '2027-01', '2027-01-26')).toMatchObject({ income: 500_000, forecast: 400_000, received: 500_000 })
  })
  it('ne gonflent pas un mois passé resté sans confirmation', () => { expect(quickView(withPay(), '2026-12', '2027-01-05').income).toBe(0) })
})

describe('Réception automatique', () => {
  it('ne fait rien sans demande, ni avant la date de paie', () => {
    expect(dueIncomes(withPay(), '2027-03-01')).toEqual([])
    expect(dueIncomes(withPay({ auto: '2026-12-25' }), '2026-12-25')).toEqual([])
  })
  it('crédite le compte une fois par mois, rattrape les mois d’absence et ne recommence pas', () => {
    const d = withPay({ auto: '2026-12-25' }), clock = at('2027-02-27'), r = receiveIncomes(d, clock)
    expect(got(r.doc)).toEqual(['2026-12-26', '2027-01-26', '2027-02-26']); expect(r.notes).toHaveLength(3)
    expect(bank(r.doc, '2027-02-27')).toBe(2_000_000); expect(receiveIncomes(r.doc, clock).doc).toBe(r.doc); checkDoc(structuredClone(r.doc))
  })
  it('ne remonte pas avant l’activation', () => { expect(got(receiveIncomes(withPay({ start: '2026-10-26', auto: '2026-12-25' }), at('2026-12-27')).doc)).toEqual(['2026-12-26']) })
  it('n’est pas recréée après une annulation', () => {
    const clock = at('2026-12-27'), d = receiveIncomes(withPay({ auto: '2026-12-25' }), clock).doc, line = quickView(d, '2026-12', clock.today).salaries[0]!
    const undone = quickUndo(d, line, '2026-12', clock)
    expect(bank(undone, clock.today)).toBe(500_000); expect(awaitsUpkeep(undone, clock.today)).toBe(false)
    expect(quickView(undone, '2026-12', clock.today).salaries[0]!.left).toBe(500_000)
  })
  it('laisse à confirmer un salaire déjà saisi à la main ce mois-ci', () => {
    const d = save(withPay({ auto: '2026-12-25' }), 'entries', entry({ kind: 'revenu', categoryId: 'rev-1', memberId: 'mem-1', amount: 500_000, date: '2026-12-10', payments: [pay(500_000)] }), D)
    expect(dueIncomes(d, '2026-12-27')).toEqual([])
  })
  it('respecte une échéance ignorée et un nouveau montant', () => {
    expect(dueIncomes(withPay({ auto: '2026-12-25', skipped: ['2026-12-26'] }), '2026-12-27')).toEqual([])
    const d = withPay({ auto: '2026-12-25', amount: 600_000, former: [{ until: '2027-01-01', amount: 500_000 }] })
    expect(receiveIncomes(d, at('2027-01-27')).doc.entries.map((e) => e.amount)).toEqual([500_000, 600_000])
  })
  it('ne crédite qu’une fois quand deux appareils passent la date en même temps', () => {
    const d = withPay({ auto: '2026-12-25' }), clock = at('2026-12-26'), a = receiveIncomes(d, clock).doc, b = receiveIncomes(d, clock).doc, m = merge(d, b, a, clock.now).doc
    expect(got(m)).toEqual(['2026-12-26']); expect(bank(m, clock.today)).toBe(1_000_000)
  })
  it('prévient sans écrire le montant du salaire', () => { const n = upkeep(withPay({ auto: '2026-12-25' }), at('2026-12-26')).notes; expect(n.at(-1)).toContain('reçu le'); expect(n.at(-1)).not.toMatch(/FCFA/) })
  it('exige un compte', () => { expect(() => withPay({ auto: '2026-12-25', accountId: '' })).toThrow() })
})

describe('Noms des deux adultes', () => {
  const old = (): Doc => { const { namesStart: _n, ...settings } = home().settings; return { ...home(), settings, members: home().members.map((m) => (m.common ? m : { ...m, name: m.id === 'mem-1' ? 'Monsieur' : 'Madame' })) } }
  it('sont en place dans un nouveau budget', () => { const d = home(); expect(d.members.map((m) => m.name)).toEqual(['Monsieur DOUKOURE', 'Madame DOUKOURE', 'Commun (foyer)']); expect(awaitsNames(d)).toBe(false) })
  it('remplacent les anciens une seule fois, salaire compris', () => {
    const d = upkeep(save(old(), 'recurring', salary({ title: 'Salaire Monsieur' }), D), D).doc
    expect(d.members.slice(0, 2).map((m) => m.name)).toEqual(['Monsieur DOUKOURE', 'Madame DOUKOURE']); expect(d.recurring[0]!.title).toBe('Salaire Monsieur DOUKOURE'); checkDoc(structuredClone(d))
    const back = save(d, 'members', { ...d.members[0]!, name: 'Monsieur' }, D); expect(addNames(back, D)).toBe(back)
  })
  it('laissent un nom déjà personnalisé', () => {
    const d = old(), mine = { ...d, members: d.members.map((m) => (m.id === 'mem-1' ? { ...m, name: 'Papa' } : m)) }
    expect(addNames(mine, D).members.slice(0, 2).map((m) => m.name)).toEqual(['Papa', 'Madame DOUKOURE'])
  })
  it('survivent à un changement de réglage', () => { expect(setSettings(home(), { alertDays: 5 }).settings.namesStart).toBe(true) })
})
