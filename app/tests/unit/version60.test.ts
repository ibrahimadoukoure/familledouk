import { describe, expect, it } from 'vitest'
import { reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { remove, restore, save } from '../../src/domain/commands'
import { balance, live } from '../../src/domain/engine'
import { hideAmounts, maskReply } from '../../src/domain/mask'
import { merge } from '../../src/domain/merge'
import { closeMonth } from '../../src/domain/pots'
import { quickView } from '../../src/domain/quick'
import { changePlan, planOf } from '../../src/domain/plan'
import { pending } from '../../src/domain/recurring'
import { cancelFeed, feedSavings, followSalaries, salarySources, savingsView, wealth, type Feed } from '../../src/domain/savings'
import { SCHOOL_AMOUNT } from '../../src/domain/school'
import { awaitsUpkeep, upkeep } from '../../src/domain/upkeep'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home, pay, recurring, transfer } from './helpers'

const M = '2026-12', PAY = 400_000
const plan = (d: Doc, lines: [string, number][], month = M) => save(d, 'budgets', reviseBudget(undefined, month, 'XOF', 0, lines.map(([categoryId, amount]) => ({ categoryId, amount }))), month < M ? at(month + '-05') : D)
const bal = (d: Doc, id: string) => balance(d, d.accounts.find((a) => a.id === id)!, D.today)
const line = (d: Doc, id: string, month = M) => quickView(d, month, D.today).lines.find((l) => l.categoryId === id)!

describe('Montant prévu de l’école', () => {
  const school = (old: number, bill = true): Doc => {
    let d = save(home(), 'categories', { id: 'perso', name: 'École du petit', kind: 'depense', nature: 'fixe', obligatory: true, archived: false }, D)
    if (bill) d = save(d, 'recurring', recurring({ id: 'mensualite', title: 'Mensualité', categoryId: 'perso', amount: old, start: '2026-10-05' }), D)
    d = plan(plan(plan(d, [['perso', old]], '2026-11'), [['perso', old], ['cat-eau', 9_000]]), [['perso', old]], '2027-01')
    return save(d, 'entries', entry({ title: 'Payé en décembre', categoryId: 'perso', amount: old, date: '2026-12-05', payments: [pay(old, { date: '2026-12-05' })] }), D)
  }
  for (const old of [31_000, 47_000, 72_000]) it(`corrige ${old} dès l’ouverture : mois en cours et suivants, paiements et mois passés intacts`, () => {
    const before = school(old); expect(awaitsUpkeep(before, D.today)).toBe(true)
    const { doc, notes } = upkeep(before, D)
    expect(notes[0]).toContain('École du petit')
    expect([line(doc, 'perso').planned, line(doc, 'perso', '2027-01').planned, line(doc, 'perso', '2027-02').planned]).toEqual([SCHOOL_AMOUNT, SCHOOL_AMOUNT, SCHOOL_AMOUNT])
    expect(doc.budgets.find((b) => b.month === '2026-11')).toEqual(before.budgets.find((b) => b.month === '2026-11'))
    expect(line(doc, 'perso').paid).toBe(old); expect(doc.entries).toEqual(before.entries); expect(line(doc, 'cat-eau').planned).toBe(9_000)
    expect(pending(doc, '2026-11-01', '2027-01-31').filter((o) => o.recurring.id === 'mensualite').at(-1)!.amount).toBe(SCHOOL_AMOUNT)
    checkDoc(structuredClone(doc))
  })
  it('une seule fois : un montant changé ensuite par l’utilisateur est respecté', () => {
    const once = upkeep(school(31_000), D).doc
    expect(upkeep(once, D).doc).toBe(once)
    const mine = changePlan(once, planOf(once, line(once, 'perso'), D.today).map((r) => ({ ...r, amount: 61_000 })), M, D)
    expect(line(upkeep(mine, D).doc, 'perso').planned).toBe(61_000)
  })
  it('sans charge mensuelle, l’enveloppe seule est corrigée', () => expect(line(upkeep(school(31_000, false), D).doc, 'perso').planned).toBe(SCHOOL_AMOUNT))
  it('mois en cours clôturé : la correction part du mois suivant', () => {
    const shut = closeMonth(school(31_000), { month: M, fromId: 'courant', amount: 5_000, released: [] }, D), { doc } = upkeep(shut, D)
    expect(line(doc, 'perso').planned).toBe(31_000); expect(line(doc, 'perso', '2027-01').planned).toBe(SCHOOL_AMOUNT)
  })
  it('un appareil resté en ancienne version ne fait pas revenir l’ancien montant', () => {
    const base = school(31_000), mine = upkeep(base, at('2026-12-25')).doc
    const other = save(base, 'entries', entry({ title: 'Autre téléphone' }), { today: '2026-12-26', now: '2026-12-26T09:00:00.000Z' })
    for (const m of [merge(base, mine, other, '2026-12-26T10:00:00.000Z').doc, merge(base, other, mine, '2026-12-26T10:00:00.000Z').doc]) {
      expect(line(m, 'perso').planned).toBe(SCHOOL_AMOUNT); expect(live(m.entries).some((e) => e.title === 'Autre téléphone')).toBe(true); expect(m.settings.schoolStart).toBe(true)
    }
  })
  it('budget sans école : rien n’est ajouté', () => { const d = plan(home(), [['cat-eau', 9_000], ['cat-sante', 8_000]]); expect(upkeep(d, D).doc.budgets).toEqual(d.budgets) })
})

/** Tous les comptes à zéro, un salaire reçu. */
const paid = (amount = PAY): Doc => {
  const d = home()
  return save({ ...d, accounts: d.accounts.map((a) => ({ ...a, opening: 0 })) }, 'entries', entry({ id: 'paie', kind: 'revenu', title: 'Salaire', categoryId: 'rev-1', memberId: 'mem-1', amount, payments: [pay(amount, { id: 'p1' })] }), D)
}
const x = (o: Partial<Feed> = {}): Feed => ({ op: 'geste-1', salaryId: 'p1', fromId: 'courant', toId: 'epargne', amount: PAY, date: D.today, note: '', ...o })

describe('Alimenter mon épargne', () => {
  it('salaire entier : revenu compté une fois, aucune dépense, patrimoine inchangé', () => {
    const before = paid(), d = feedSavings(before, x(), D), v = savingsView(d, M, D.today), month = quickView(d, M, D.today)
    expect([month.received, month.spent, v.monthIn.total, bal(d, 'courant'), bal(d, 'epargne'), wealth(d, D.today).total]).toEqual([PAY, 0, PAY, 0, PAY, PAY])
    expect(month.balance).toBe(PAY); expect(wealth(before, D.today).total).toBe(PAY); checkDoc(structuredClone(d))
  })
  it('partie du salaire, puis le reste, jamais plus que le salaire', () => {
    let d = feedSavings(paid(), x({ amount: 150_000 }), D)
    expect([bal(d, 'courant'), bal(d, 'epargne'), salarySources(d, D.today)[0]!.left]).toEqual([250_000, 150_000, 250_000])
    expect(() => feedSavings(d, x({ op: 'geste-2', amount: 250_001 }), D)).toThrow()
    d = feedSavings(d, x({ op: 'geste-2', amount: 250_000 }), D); expect([bal(d, 'courant'), bal(d, 'epargne')]).toEqual([0, PAY])
  })
  it('double clic, deux gestes, deux téléphones : un seul versement', () => {
    const base = paid(), part = x({ amount: 100_000 }), once = feedSavings(base, part, D)
    expect(feedSavings(once, part, D)).toBe(once)
    const all = feedSavings(base, x(), D)
    expect(() => feedSavings(all, x({ op: 'geste-2' }), D)).toThrow(); expect(() => feedSavings(all, x(), D)).toThrow()
    const m = merge(base, feedSavings(base, x({ op: 'tel-1' }), D), feedSavings(base, x({ op: 'tel-2' }), D), D.now).doc
    expect(live(m.transfers)).toHaveLength(1); expect(bal(m, 'epargne')).toBe(PAY)
  })
  it('jamais plus que l’argent présent, même daté d’avant une dépense', () => {
    const d = save(paid(), 'entries', entry({ amount: 90_000, date: '2026-12-20', payments: [pay(90_000, { date: '2026-12-20' })] }), D)
    expect(() => feedSavings(d, x(), D)).toThrow(); expect(() => feedSavings(d, x({ date: '2026-12-12' }), D)).toThrow()
    expect(bal(feedSavings(d, x({ amount: 310_000, date: '2026-12-12' }), D), 'courant')).toBe(0)
    expect(() => feedSavings(d, x({ salaryId: null, amount: 310_001 }), D)).toThrow()
  })
  it('annuler rétablit les soldes, puis le versement peut être refait', () => {
    let d = feedSavings(paid(), x(), D); d = cancelFeed(d, live(d.transfers)[0]!.id, D)
    expect([bal(d, 'courant'), bal(d, 'epargne'), savingsView(d, M, D.today).allIn.total]).toEqual([PAY, 0, 0])
    expect(cancelFeed(d, 'ep-p1', D)).toBe(d); expect(bal(feedSavings(d, x({ op: 'geste-2' }), D), 'epargne')).toBe(PAY)
  })
  it('un virement déjà fait par une ancienne version compte : pas de second versement', () => {
    const d = save(paid(), 'transfers', transfer({ id: 'ep-p1', sent: PAY, received: PAY }), D)
    expect(salarySources(d, D.today)[0]).toMatchObject({ moved: PAY, left: 0 }); expect(() => feedSavings(d, x(), D)).toThrow(); expect(savingsView(d, M, D.today).allIn.total).toBe(PAY)
  })
  it('salaire annulé, rétabli ou corrigé : le versement suit', () => {
    const d = feedSavings(paid(), x(), D), gone = followSalaries(d, remove(d, 'entries', 'paie', D), D)
    expect([bal(gone, 'courant'), bal(gone, 'epargne')]).toEqual([0, 0])
    expect(bal(followSalaries(gone, restore(gone, 'entries', 'paie', D), D), 'epargne')).toBe(PAY)
    const e = d.entries.find((y) => y.id === 'paie')!, less = followSalaries(d, save(d, 'entries', { ...e, amount: 300_000, payments: [pay(300_000, { id: 'p2' })] }, D), D)
    expect([bal(less, 'courant'), bal(less, 'epargne')]).toEqual([0, 300_000])
  })
  it('l’ancienne épargne automatique s’arrête, ses virements restent, aucun autre ne se crée', () => {
    let d = save(paid(), 'transfers', transfer({ id: 'ep-p1', sent: PAY, received: PAY }), D)
    d = { ...d, settings: { ...d.settings, autoSave: { memberId: 'mem-1', start: '2026-12-01', toId: 'epargne' } as never } }
    const { doc } = upkeep(d, D); expect(doc.settings.autoSave).toBeUndefined(); expect(live(doc.transfers)).toHaveLength(1)
    const next = save(doc, 'entries', entry({ kind: 'revenu', categoryId: 'rev-1', memberId: 'mem-1', amount: PAY, payments: [pay(PAY)] }), D)
    expect(live(followSalaries(doc, next, D).transfers)).toHaveLength(1)
  })
  it('mois suivant : versements du mois à zéro, cumul conservé', () => {
    const d = feedSavings(paid(), x(), D), v = savingsView(d, '2027-01', '2027-01-03'); expect([v.monthIn.total, v.allIn.total, v.total.total]).toEqual([0, PAY, PAY])
  })
})

describe('Salaires sans validation', () => {
  /** Budget d'avant la 6.0 : la marque n'existe pas encore. */
  const old = (): Doc => { const d = home(), { salaryStart: _s, ...settings } = d.settings; return { ...d, settings } }
  const salary = (o = {}) => save(old(), 'recurring', recurring({ id: 'sal', kind: 'revenu', title: 'Salaire', categoryId: 'rev-1', memberId: 'mem-1', amount: PAY, start: '2026-12-10', ...o }), D)
  it('réception au jour de paie, sans inventer la paie passée non confirmée, sans rien verser à l’épargne', () => {
    const { doc } = upkeep(salary(), D); expect(live(doc.entries)).toHaveLength(0); expect(quickView(doc, M, D.today).received).toBe(0)
    const later = upkeep(doc, at('2027-01-10')).doc; expect(live(later.entries).map((e) => e.date)).toEqual(['2027-01-10']); expect(later.transfers).toHaveLength(0)
    expect(upkeep(later, at('2027-01-10')).doc).toBe(later)
  })
})

describe('Réception choisie à la main', () => {
  it('un salaire réglé sans réception automatique le reste', () => {
    const d = save(home(), 'recurring', recurring({ kind: 'revenu', title: 'Salaire', categoryId: 'rev-1', memberId: 'mem-1', amount: PAY, start: '2026-12-25' }), D)
    expect(upkeep(d, D).doc.entries).toHaveLength(0); expect(quickView(d, M, D.today).received).toBe(0)
  })
})

describe('Montants masqués', () => {
  it('cache FCFA et dollars, laisse les dépenses', () => {
    expect(hideAmounts('Reçu : 310 000 FCFA et 1 200,50 $ CA')).not.toMatch(/\d/)
    const r = maskReply('Dépenses du mois', ['Loyer : 90 000 FCFA', 'Votre épargne : 12 000 FCFA']); expect(r.items[0]).toContain('90 000'); expect(r.items[1]).not.toMatch(/\d/)
  })
})
