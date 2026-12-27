import { describe, expect, it } from 'vitest'
import { findBudget, proposeBudget, reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { dues } from '../../src/domain/commitments'
import { applyList, readList } from '../../src/domain/pastelist'
import { closeMonth, closureView, CAGNOTTE } from '../../src/domain/pots'
import { balance } from '../../src/domain/engine'
import { lineOf, quickPay, quickView, setUnused } from '../../src/domain/quick'
import { pending } from '../../src/domain/recurring'
import { partsOf, planReceipt } from '../../src/domain/scan'
import { autoSalaries, manualSalaries, receiveIncomes } from '../../src/domain/upkeep'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home, recurring } from './helpers'

const M = '2026-12', T = D.today
const plan = (d: Doc, lines: [string, number][], month = M) => save(d, 'budgets', reviseBudget(undefined, month, 'XOF', 900_000, lines.map(([categoryId, amount]) => ({ categoryId, amount }))), D)
const line = (d: Doc, id: string) => lineOf(d, id, M, T)

describe('Dépense prévue mais non utilisée', () => {
  const base = () => save(plan(home(), [['cat-menage', 60_000], ['cat-loisirs', 20_000]]), 'recurring', recurring({}), D)
  it('libère le montant, retire l’échéance attendue, garde le prévu ; décocher rétablit tout', () => {
    const d = base(), off = setUnused(d, 'cat-menage', M, true, D); checkDoc(structuredClone(off))
    expect(line(off, 'cat-menage')).toMatchObject({ planned: 60_000, paid: 0, left: 60_000, unused: true, settled: true })
    expect(quickView(off, M, T).forecast! - quickView(d, M, T).forecast!).toBe(60_000)
    expect([pending(d, M + '-01', M + '-31').length, pending(off, M + '-01', M + '-31').length, pending(off, '2027-01-01', '2027-01-31').length]).toEqual([1, 0, 1])
    expect([dues(d, M, T, 'XOF').length, dues(off, M, T, 'XOF').length]).toEqual([1, 0])
    const back = setUnused(off, 'cat-menage', M, false, D); expect(line(back, 'cat-menage').unused).toBeUndefined(); expect(quickView(back, M, T).forecast).toBe(quickView(d, M, T).forecast)
  })
  it('va à la Cagnotte à la clôture, et revient comme prévu le mois suivant', () => {
    const off = setUnused(base(), 'cat-menage', M, true, D), rest = closureView(off, M, T).rests.find((r) => r.id === 'cat-menage')!
    expect(rest).toMatchObject({ left: 60_000, keep: false })
    const done = closeMonth(off, { month: M, fromId: 'courant', amount: 60_000, released: ['cat-menage'] }, D)
    expect(balance(done, done.accounts.find((a) => a.id === CAGNOTTE)!, T)).toBe(60_000); expect(quickView(done, M, T).forecast).toBe(quickView(off, M, T).forecast! - 60_000)
    expect(() => setUnused(done, 'cat-loisirs', M, true, D)).toThrow('clôturé'); expect(proposeBudget(off, '2027-01', 'XOF', false).lines).toContainEqual({ categoryId: 'cat-menage', amount: 60_000 })
  })
  it('un paiement l’emporte sur la case, et la facture prévue est réglée une seule fois', () => {
    const off = setUnused(base(), 'cat-menage', M, true, D), d = quickPay(off, line(off, 'cat-menage'), { month: M, amount: 60_000, accountId: 'courant', date: T }, D)
    expect(line(d, 'cat-menage')).toMatchObject({ paid: 60_000, left: 0 }); expect(findBudget(d, M, 'XOF')!.unused).toEqual([]); expect(d.entries).toHaveLength(1); expect(d.entries[0]!.recurringId).toBeTruthy()
    const other = save(off, 'entries', entry({ categoryId: 'cat-menage', amount: 5_000, payments: [{ id: 'x', date: T, accountId: 'courant', amount: 5_000, accountAmount: 5_000, method: 'Espèces' }] }), D)
    expect(line(other, 'cat-menage').unused).toBeUndefined(); expect(pending(other, M + '-01', M + '-31')).toHaveLength(1)
  })
  it('refuse un poste déjà payé ou une facture enregistrée encore due ; une révision du budget garde la case', () => {
    const paid = quickPay(base(), line(base(), 'cat-loisirs'), { month: M, amount: 3_000, accountId: 'courant', date: T }, D); expect(() => setUnused(paid, 'cat-loisirs', M, true, D)).toThrow('déjà enregistrée')
    expect(() => setUnused(save(base(), 'entries', entry({ categoryId: 'cat-loisirs' }), D), 'cat-loisirs', M, true, D)).toThrow('attend encore un paiement')
    const off = setUnused(base(), 'cat-loisirs', M, true, D), b = findBudget(off, M, 'XOF')!
    expect(reviseBudget(b, M, 'XOF', 1, [{ categoryId: 'cat-loisirs', amount: 9_000 }]).unused).toEqual(['cat-loisirs'])
  })
})

describe('Salaires permanents', () => {
  it('collés une fois, reçus seuls chaque mois ; un salaire déjà réglé peut le devenir', () => {
    const x = { month: M, currency: 'XOF' as const, date: '2026-12-28', accountId: 'courant', auto: true }
    const d = applyList(home(), readList(home(), 'salaire monsieur 310 000, salaire madame 290 000', M, 'XOF').rows, x, D), march = at('2027-03-01')
    expect(manualSalaries(d)).toEqual([]); const got = receiveIncomes(d, march).doc
    expect(got.entries.map((e) => [e.date, e.amount])).toEqual([['2026-12-28', 310_000], ['2027-01-28', 310_000], ['2027-02-28', 310_000], ['2026-12-28', 290_000], ['2027-01-28', 290_000], ['2027-02-28', 290_000]])
    expect(receiveIncomes(got, march).doc).toBe(got)
    const hand = applyList(home(), readList(home(), 'salaire madame 290 000', M, 'XOF').rows, { ...x, date: '2026-12-10', auto: false }, D); expect(manualSalaries(hand)).toHaveLength(1)
    const set = autoSalaries(hand, D); expect(receiveIncomes(set, D).doc.entries).toEqual([]); expect(receiveIncomes(set, at('2027-01-10')).doc.entries.map((e) => e.date)).toEqual(['2027-01-10'])
  })
})

describe('Corriger une charge par la liste', () => {
  const x = { month: M, currency: 'XOF' as const, date: T, accountId: 'courant' }
  it('charge retrouvée par son intitulé, accents et liaisons ignorés : facture et enveloppe suivent, mois préparés compris', () => {
    let d = save(home(), 'recurring', recurring({ id: 'cours', title: 'École de musique', categoryId: 'cat-education', amount: 30_000, start: '2026-10-28' }), D)
    d = plan(plan(d, [['cat-education', 42_000], ['cat-eau', 9_000]]), [['cat-education', 42_000]], '2027-01')
    const { rows } = readList(d, 'ecole d’musique 35 000', M, 'XOF'); expect(rows).toMatchObject([{ kind: 'charge', current: 30_000, amount: 35_000 }])
    const n = applyList(d, rows, x, D); expect(n.recurring[0]).toMatchObject({ amount: 35_000 }); expect(pending(n, '2026-11-01', M + '-31').map((o) => o.amount)).toEqual([30_000, 35_000])
    expect(n.budgets.map((b) => b.lines.map((l) => l.revised))).toEqual([[47_000, 9_000], [47_000]]); checkDoc(structuredClone(n))
  })
  it('catégorie personnalisée : le poste et sa seule charge mensuelle changent ensemble', () => {
    let d = save(home(), 'categories', { id: 'perso', name: 'École de musique', kind: 'depense', nature: 'fixe', obligatory: true, archived: false }, D)
    d = plan(save(d, 'recurring', recurring({ title: 'Mensualité', categoryId: 'perso', amount: 30_000 }), D), [['perso', 30_000]])
    const { rows } = readList(d, 'École d’musique : 35 000', M, 'XOF'); expect(rows).toMatchObject([{ kind: 'poste', categoryId: 'perso', current: 30_000 }])
    const n = applyList(d, rows, x, D); expect([n.recurring[0]!.amount, n.budgets[0]!.lines[0]!.revised]).toEqual([35_000, 35_000])
  })
})

describe('Catégories distinguées sur une photo', () => {
  const see = (raw: string, d = plan(home(), [['cat-alimentation', 100_000], ['cat-sante', 60_000], ['cat-entretien', 20_000], ['cat-logement', 90_000], ['cat-electricite', 40_000], ['cat-eau', 20_000]])) => planReceipt(d, raw, 'XOF', T, 'courant')
  const by = (s: ReturnType<typeof see>) => Object.fromEntries(s.parts.map((p) => [p.categoryId, p.amount]))
  it('un ticket mélangé est séparé et chaque article reste visible', () => {
    const s = see('SUPERMARCHE LES PALMIERS\n24/12/2026\nRIZ PARFUME 9 000\nLESSIVE OMO 3 000\nDOLIPRANE 1 500\nTOTAL 13 500')
    expect(by(s)).toEqual({ 'cat-alimentation': 9_000, 'cat-entretien': 3_000, 'cat-pharmacie': 1_500 }); expect(s.doubts).toEqual([]); expect(s.articles.map((a) => a.categoryId)).toEqual(['cat-alimentation', 'cat-entretien', 'cat-pharmacie'])
  })
  it('une liste photographiée range loyer, courant et eau dans leurs postes, et attend toujours une validation sans total', () => {
    const s = see('DEPENSES DE DECEMBRE\nLoyer 80 000\nCourant 30 000\nEau 12 000\nNourriture 40 000')
    expect(by(s)).toEqual({ 'cat-logement': 80_000, 'cat-electricite': 30_000, 'cat-eau': 12_000, 'cat-alimentation': 40_000 }); expect(s.doubts).toContain('cette liste n’a pas de total')
  })
  it('somme incomplète : réparti, le reste nommé, jamais enregistré seul ; somme trop forte : pas de répartition', () => {
    const s = see('SUPERMARCHE LES PALMIERS\n24/12/2026\nRIZ 9 000\nDOLIPRANE 1 500\nTOTAL 13 500'); expect(by(s)).toEqual({ 'cat-alimentation': 12_000, 'cat-pharmacie': 1_500 }); expect(s.doubts).toContain('la somme des articles lus ne donne pas le total'); expect(s.articles.at(-1)).toMatchObject({ label: 'Reste non détaillé', amount: 3_000 })
    expect(by(see('SUPERMARCHE LES PALMIERS\n24/12/2026\nRIZ 9 000\nDOLIPRANE 15 000\nTOTAL 13 500'))).toEqual({ 'cat-alimentation': 13_500 })
  })
  it('restaurant : tout le ticket reste en loisirs, même si l’on y mange du riz', () => expect(by(see('RESTAURANT LE MAQUIS\n24/12/2026\nPOULET BRAISE 6 000\nRIZ 1 000\nTOTAL 7 000'))).toEqual({ 'cat-loisirs': 7_000 }))
  it('un article reclassé à la main change les totaux, pas la somme', () => {
    const s = see('SUPERMARCHE LES PALMIERS\n24/12/2026\nRIZ PARFUME 9 000\nLESSIVE OMO 3 000\nTOTAL 12 000'), p = partsOf(s.articles.map((a) => ({ ...a, categoryId: 'cat-alimentation' })), 'x'); expect(p).toMatchObject([{ categoryId: 'cat-alimentation', amount: 12_000 }])
  })
})
