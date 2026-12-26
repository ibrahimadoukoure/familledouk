import { describe, expect, it } from 'vitest'
import { remove, restore, save, trimHistory } from '../../src/domain/commands'
import { balance, flows, monthView, yearRows } from '../../src/domain/engine'
import { budgetView, findBudget, reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { detailIn, reply } from '../../src/domain/assistant'
import { groupTyped, parseAmount } from '../../src/domain/money'
import { quickPay, quickView } from '../../src/domain/quick'
import { journal } from '../../src/domain/journal'
import { merge } from '../../src/domain/merge'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home, pay, recurring } from './helpers'

const rate = (d: Doc) => save(d, 'rates', { date: '2026-12-01', xofPerCad: '400', source: 'fictif' }, D)
const live = (d: Doc) => d.entries.filter((e) => !e.deletedAt)

describe('Paiement depuis un compte d’une autre devise', () => {
  // Facture de 100,00 $ CA réglée depuis le compte FCFA, réellement débité de 43 500 (et non 40 000 au taux de référence).
  const d = save(rate(home()), 'entries', entry({ currency: 'CAD', amount: 10_000, payments: [pay(10_000, { accountId: 'courant', accountAmount: 43_500 })] }), D)
  it('les dépenses suivent le montant réellement débité, comme le solde', () => {
    expect(monthView(d, '2026-12', D.today).spent.total).toBe(43_500)
    expect(balance(d, d.accounts[0]!, D.today)).toBe(500_000 - 43_500)
    expect(yearRows(d, '2026', D.today).at(-1)!.net.total).toBe(-43_500)
  })
  it('sans taux connu, le total reste exact au lieu d’être « sans taux »', () => {
    const v = monthView({ ...d, rates: [] }, '2026-12', D.today).spent
    expect([v.total, v.missing]).toEqual([43_500, []])
  })
  it('le budget en dollars garde le montant de la facture', () => {
    const b = save(d, 'budgets', reviseBudget(undefined, '2026-12', 'CAD', 0, [{ categoryId: 'cat-divers', amount: 20_000 }]), D)
    expect(budgetView(b, findBudget(b, '2026-12', 'CAD')!).actual).toBe(10_000)
  })
})

describe('Remboursements', () => {
  const d0 = save(home(), 'entries', { ...entry({ amount: 50_000, categoryId: 'cat-sante', payments: [pay(50_000)] }), id: 'e1' }, D)
  const { history: _h, createdAt: _c, updatedAt: _u, ...e1 } = d0.entries[0]!
  const back = (amount: number) => ({ ...e1, refunds: [pay(amount, { date: '2026-12-20' })] })
  const d = save(d0, 'entries', back(30_000), D)
  it('réduit la dépense et recrédite le compte, sans créer de revenu', () => {
    const v = monthView(d, '2026-12', D.today)
    expect([v.spent.total, v.received.total, balance(d, d.accounts[0]!, D.today)]).toEqual([20_000, 0, 480_000])
    expect(journal(d)[0]!.refunded).toBe(30_000)
  })
  it('refuse plus que le montant payé, et un remboursement sur un revenu', () => {
    expect(() => save(d0, 'entries', back(50_001), D)).toThrow('dépassent')
    expect(() => save(home(), 'entries', entry({ kind: 'revenu', categoryId: 'rev-1', payments: [pay(10_000)], refunds: [pay(1)] }), D)).toThrow('Seule une dépense')
    expect(() => checkDoc({ ...d, entries: [{ ...d.entries[0]!, refunds: [pay(60_000)] }] })).toThrow('remboursement supérieur')
  })
  it('compte au mois où l’argent revient', () => {
    const later = at('2027-01-10'), x = save(d0, 'entries', { ...e1, refunds: [pay(30_000, { date: '2027-01-05' })] }, later)
    expect(flows(x).map((f) => [f.date, f.amount])).toEqual([['2026-12-10', 50_000], ['2027-01-05', -30_000]])
  })
})

describe('Budget créé par erreur', () => {
  const plan = (n: number) => reviseBudget(undefined, '2027-02', 'CAD', 0, [{ categoryId: 'cat-divers', amount: n }])
  const d = save(home(), 'budgets', plan(5), D), id = d.budgets[0]!.id, gone = remove(d, 'budgets', id, D)
  it('se supprime, se restaure et se recrée sans doublon', () => {
    expect(findBudget(gone, '2027-02', 'CAD')).toBeUndefined()
    expect(findBudget(restore(gone, 'budgets', id, D), '2027-02', 'CAD')!.lines[0]!.revised).toBe(5)
    const again = save(gone, 'budgets', plan(9), D)
    expect([again.budgets.length, findBudget(again, '2027-02', 'CAD')!.lines[0]!.revised]).toEqual([1, 9]); checkDoc(again)
  })
  it('un mois passé reste figé', () => expect(() => remove(d, 'budgets', id, at('2027-03-01'))).toThrow('figé'))
})

describe('Saisie rapide', () => {
  it.each([['Pharmacie doliprane 5000', 'Pharmacie doliprane'], ['Courses 15 000', 'Courses'], ['payé taxi aéroport 7 500 FCFA', 'Taxi aéroport'], ['5000', ''], ['resto 12 mille', 'Resto'], ['lait 2 boîtes 3000', 'Lait 2 boîtes']])('« %s » garde « %s »', (t, x) => expect(detailIn(t)).toBe(x))
  it('la précision devient l’intitulé de la dépense', () => {
    const d = home(), a = reply(d, 'Pharmacie doliprane 5000', '2026-12', D.today).drafts![0]!
    const line = { id: a.categoryId, kind: 'depense' as const, name: 'Pharmacie', categoryId: a.categoryId, fixed: false, planned: 0, paid: 0, left: 0 }
    const e = quickPay(d, line, { month: '2026-12', amount: parseAmount(a.amount, 'XOF')!, accountId: 'courant', date: a.date, detail: a.label }, D).entries[0]!
    expect([e.title, e.categoryId, e.amount]).toEqual(['Pharmacie doliprane', 'cat-pharmacie', 5000])
  })
  it('signale les montants tenus dans l’autre devise', () => {
    const d = save(home(), 'entries', entry({ currency: 'CAD', amount: 1_250, payments: [pay(1_250, { accountId: 'canada' })] }), D), v = quickView(d, '2026-12', D.today)
    expect([v.spent, v.others]).toEqual([0, [{ currency: 'CAD', received: 0, spent: 1_250, planned: 0 }]])
    expect(quickView(home(), '2026-12', D.today).others).toEqual([])
  })
})

it('Milliers séparés pendant la frappe, sans changer la valeur lue', () => {
  const g = (t: string, c: 'XOF' | 'CAD') => groupTyped(t, c).replace(/\u202f/g, ' ')
  expect([g('1500000', 'XOF'), g('1 5000', 'XOF'), g('-1234', 'XOF'), g('15.000', 'XOF'), g('1234,5', 'CAD'), g('1234,', 'CAD'), g('abc', 'XOF'), g('', 'XOF')]).toEqual(['1 500 000', '15 000', '-1 234', '15.000', '1 234,5', '1 234,', 'abc', ''])
  expect(parseAmount(groupTyped('1500000', 'XOF'), 'XOF')).toBe(1_500_000)
})

it('Historique allégé : création et dernières étapes gardées, montants intacts', () => {
  let d = save(home(), 'entries', { ...entry({ amount: 1, payments: [] }), id: 'e' }, at('2026-12-25'))
  for (let i = 2; i <= 9; i++) d = save(d, 'entries', { ...entry({ amount: i }), id: 'e' }, D)
  const { doc, removed } = trimHistory(d, '2027-06-01'), e = doc.entries[0]!
  expect([removed, e.history.length, e.history[0]!.action, e.amount]).toEqual([5, 4, 'création', 9])
  expect(trimHistory(d, '2026-01-01')).toEqual({ doc: d, removed: 0 })
})

describe('Fusion de deux appareils', () => {
  const NOW = '2026-12-25T13:00:00.000Z', late = { ...D, now: '2026-12-25T12:30:00.000Z' }
  const base = save(save(home(), 'entries', { ...entry({ title: 'Commune' }), id: 'c' }, D), 'recurring', { ...recurring({ start: '2026-12-05' }), id: 'r' }, D)
  const m = (a: Doc, b: Doc) => merge(base, a, b, NOW)
  it('réunit les saisies des deux côtés et reste stable si on recommence', () => {
    const a = save(base, 'entries', entry({ title: 'A' }), D), b = save(base, 'entries', entry({ title: 'B' }), D), r = m(a, b)
    expect(live(r.doc).map((e) => e.title).sort()).toEqual(['A', 'B', 'Commune']); expect(r.notes).toEqual([])
    expect(merge(base, a, r.doc, NOW).doc).toEqual(r.doc)
    expect(merge(base, a, a, NOW).doc).toBe(a)
  })
  it('garde la modification d’un seul côté, suppression comprise', () => {
    const a = remove(base, 'entries', 'c', D), b = save(base, 'entries', entry({ title: 'B' }), D)
    expect(live(m(a, b).doc).map((e) => e.title)).toEqual(['B']); expect(live(m(b, a).doc).map((e) => e.title)).toEqual(['B'])
  })
  it('même fiche des deux côtés : un libellé suit la version la plus récente, un montant attend le choix du foyer', () => {
    const a = save(base, 'entries', { ...entry({ title: 'Commune', amount: 111 }), id: 'c' }, late), b = save(base, 'entries', { ...entry({ title: 'Commune', amount: 222 }), id: 'c' }, D)
    for (const r of [m(a, b), m(b, a)]) { const e = r.doc.entries[0]!; expect([e.amount, e.dispute!.other.amount, r.notes.length]).toEqual([111, 222, 1]) }
    const n = (t: string, c: typeof D) => save(base, 'entries', { ...entry({ title: t }), id: 'c' }, c), r = m(n('Courses', late), n('Marché', D)), e = r.doc.entries[0]!
    expect([e.title, e.history.at(-1)!.action, e.history.at(-1)!.before!.title, e.dispute]).toEqual(['Courses', 'autre version écartée', 'Marché', undefined])
  })
  it('même échéance payée deux fois : comptée une seule fois', () => {
    const occ = entry({ title: 'Ménage', categoryId: 'cat-menage', recurringId: 'r', occurrence: '2026-12-05', payments: [pay(10_000)] })
    const r = m(save(base, 'entries', occ, D), save(base, 'entries', occ, D))
    expect(monthView(r.doc, '2026-12', D.today).spent.total).toBe(10_000); expect(r.notes[0]).toContain('déjà enregistré')
  })
  it('budget préparé des deux côtés : un seul reste, l’autre est conservé dans l’historique', () => {
    const b = (n: number) => save(base, 'budgets', reviseBudget(undefined, '2026-12', 'XOF', 0, [{ categoryId: 'cat-divers', amount: n }]), D), r = m(b(5), b(7))
    expect([r.doc.budgets.length, r.doc.budgets[0]!.lines[0]!.revised, r.notes.length]).toEqual([1, 7, 1]); expect(m(b(5), b(5)).notes).toEqual([])
  })
  it('compte supprimé d’un côté mais utilisé de l’autre : conservé', () => {
    const r = m(remove(base, 'accounts', 'caisse', D), save(base, 'entries', entry({ payments: [pay(10_000, { accountId: 'caisse' })] }), D))
    expect(r.doc.accounts.find((a) => a.id === 'caisse')!.deletedAt).toBeUndefined(); expect(r.notes[0]).toContain('conservée')
  })
  it('devise d’un compte changée pendant qu’il servait : refus plutôt qu’un montant faux', () => {
    const c = base.accounts.find((a) => a.id === 'caisse')!
    expect(() => m(save(base, 'accounts', { ...c, currency: 'CAD' }, D), save(base, 'entries', entry({ payments: [pay(10_000, { accountId: 'caisse' })] }), D))).toThrow('devise')
  })
  it('réglages champ par champ, notes réunies', () => {
    const a = { ...base, settings: { ...base.settings, alertDays: 9 }, monthNotes: { '2026-12': 'un' } }, b = { ...base, settings: { ...base.settings, lockMinutes: 3 }, monthNotes: { '2026-12': 'deux' } }, r = m(a, b)
    expect([r.doc.settings.alertDays, r.doc.settings.lockMinutes, r.doc.monthNotes!['2026-12']]).toEqual([9, 3, 'deux\nun'])
  })
  it('historique allégé d’un côté : aucune fausse alerte', () => {
    const long = [1, 2, 3, 4, 5, 6].reduce((d, i) => save(d, 'entries', { ...entry({ title: 'Commune', amount: i }), id: 'c' }, D), base)
    const r = merge(long, trimHistory(long, '2027-01-01').doc, save(long, 'entries', { ...entry({ title: 'Commune', amount: 99 }), id: 'c' }, late), NOW)
    expect([r.doc.entries[0]!.amount, r.notes]).toEqual([99, []])
  })
})
