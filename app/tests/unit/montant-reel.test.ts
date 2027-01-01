import { describe, expect, it } from 'vitest'
import { reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { dues } from '../../src/domain/commitments'
import { balance, live } from '../../src/domain/engine'
import { closureView } from '../../src/domain/pots'
import { isDone, lineOf, quickReal, quickUndo, quickView, undoBatch } from '../../src/domain/quick'
import { planReceipt, savePart, type Scan } from '../../src/domain/scan'
import { train } from '../../src/domain/classify'
import { readReceipt } from '../../src/domain/receipt'
import type { Doc } from '../../src/domain/types'
import { D, entry, home, pay, recurring } from './helpers'

const M = '2026-12', T = D.today
const budget = (d = home()) => save(d, 'budgets', reviseBudget(undefined, M, 'XOF', 1_000_000, [
  { categoryId: 'cat-electricite', amount: 40_000 }, { categoryId: 'cat-sante', amount: 65_000 }, { categoryId: 'cat-alimentation', amount: 100_000 }, { categoryId: 'cat-eau', amount: 20_000 }]), D)
const line = (d: Doc, id: string) => lineOf(d, id, M, T)
const real = (d: Doc, id: string, amount: number, o: { total?: boolean; final?: boolean } = {}) => quickReal(d, line(d, id), { month: M, amount, accountId: 'courant', date: T, total: o.total ?? true, ...(o.final ? { final: true } : {}) }, D)
const cash = (d: Doc) => balance(d, d.accounts.find((a) => a.id === 'courant')!, T)
const view = (d: Doc) => quickView(d, M, T)

describe('Montant réel d’un poste', () => {
  it('moins que prévu : le poste est terminé, le reste redevient disponible et va à la clôture', () => {
    const before = budget(), d = real(before, 'cat-electricite', 35_000, { final: true })
    expect(line(d, 'cat-electricite')).toMatchObject({ planned: 40_000, paid: 35_000, left: 5_000, settled: true }); expect(isDone(line(d, 'cat-electricite'))).toBe(true)
    expect(view(d).forecast! - view(before).forecast!).toBe(5_000)
    expect(closureView(d, M, T).rests.find((r) => r.id === 'cat-electricite')).toMatchObject({ left: 5_000, keep: false }); checkDoc(d)
  })
  it('moins que prévu sans terminer : le reste demeure réservé', () => {
    const before = budget(), d = real(before, 'cat-sante', 15_000)
    expect(line(d, 'cat-sante').settled).toBeUndefined(); expect(view(d).forecast).toBe(view(before).forecast)
  })
  it('plus que prévu : le dépassement est compté une fois', () => {
    const d = real(budget(), 'cat-electricite', 46_000)
    expect(line(d, 'cat-electricite')).toMatchObject({ paid: 46_000, left: -6_000 }); expect(closureView(d, M, T).over).toBe(6_000); expect(cash(d)).toBe(454_000)
  })
  it('corrige un total déjà validé, à la hausse comme à la baisse, sans doublon', () => {
    let d = real(budget(), 'cat-electricite', 40_000); d = real(d, 'cat-electricite', 45_000); expect(cash(d)).toBe(455_000)
    d = real(d, 'cat-electricite', 32_000, { final: true }); expect([cash(d), line(d, 'cat-electricite').paid]).toEqual([468_000, 32_000]); expect(line(d, 'cat-electricite').settled).toBe(true)
    d = real(d, 'cat-electricite', 32_000); expect(line(d, 'cat-electricite').settled).toBeUndefined(); expect(cash(d)).toBe(468_000)
    d = real(d, 'cat-electricite', 0); expect(cash(d)).toBe(500_000); checkDoc(d)
    expect(() => real(d, 'cat-electricite', 0)).toThrow('supérieur à zéro')
  })
  it('solde la facture attendue à son montant réel, et la rétablit si la saisie est annulée ou rouverte', () => {
    const bill = save(budget(), 'recurring', recurring({ id: 'cie', title: 'CIE', categoryId: 'cat-electricite', amount: 40_000, start: '2026-12-12' }), D)
    const owed = (d: Doc) => dues(d, M, T, 'XOF').filter((x) => x.categoryId === 'cat-electricite').map((x) => x.amount)
    const d = real(bill, 'cat-electricite', 35_000, { final: true })
    expect(owed(d)).toEqual([]); expect(line(d, 'cat-electricite').settled).toBe(true); expect(view(d).forecast! - view(bill).forecast!).toBe(5_000)
    expect(owed(real(d, 'cat-electricite', 35_000))).toEqual([5_000]); expect(owed(quickUndo(d, line(d, 'cat-electricite'), M, D))).toEqual([40_000])
    const hand = save(budget(), 'entries', entry({ id: 'f', title: 'Facture CIE', categoryId: 'cat-electricite', amount: 40_000 }), D), paid = real(hand, 'cat-electricite', 35_000, { final: true })
    expect(paid.entries.find((e) => e.id === 'f')).toMatchObject({ amount: 35_000 }); expect(quickUndo(paid, line(paid, 'cat-electricite'), M, D).entries.find((e) => e.id === 'f')).toMatchObject({ amount: 40_000, payments: [] }); checkDoc(paid)
  })
  it('termine un poste réglé depuis les opérations, sans toucher au montant, et refuse de le baisser', () => {
    const d = save(budget(), 'entries', entry({ categoryId: 'cat-electricite', amount: 30_000, payments: [pay(30_000)] }), D)
    expect(line(real(d, 'cat-electricite', 30_000, { final: true }), 'cat-electricite').settled).toBe(true); expect(cash(real(d, 'cat-electricite', 30_000, { final: true }))).toBe(470_000)
    expect(() => real(d, 'cat-electricite', 20_000)).toThrow('dans les opérations')
  })
  it('une autre facture encore due empêche de tenir le poste pour terminé', () => {
    let d = save(budget(), 'entries', entry({ title: 'A', categoryId: 'cat-eau', amount: 12_000 }), D); d = save(d, 'entries', entry({ title: 'B', categoryId: 'cat-eau', amount: 8_000, date: '2026-12-12' }), D)
    expect(line(real(d, 'cat-eau', 10_000, { final: true }), 'cat-eau').settled).toBeUndefined()
  })
  it('ajoute une dépense à une enveloppe déjà entamée', () => { const d = real(real(budget(), 'cat-alimentation', 15_000), 'cat-alimentation', 20_000, { total: false }); expect(line(d, 'cat-alimentation')).toMatchObject({ paid: 35_000, left: 65_000 }) })
})

const PHARMA = 'PHARMACIE DU JARDIN\nAbidjan\n20/12/2026 18:42\nSIROP TOUX 3 400\nPARACETAMOL 1 250\nTOTAL A PAYER 4 650 FCFA\nESPECES 10 000\nMONNAIE RENDUE 5 350'
const MIXED = 'SUPERETTE LES PALMIERS\n24/12/2026\nRIZ PARFUME 5KG 4 750\nPOULET 9 950\nSAVON LESSIVE 1 500\nDOLIPRANE 1 200\nTOTAL A PAYER 17 400 FCFA'
const record = (d: Doc, s: Scan) => s.parts.reduce((x, p, i) => savePart(x, { ...p, batch: 'b' + i, date: s.date, accountId: s.accountId }, D), d)
describe('Reçu rangé automatiquement', () => {
  it('reçu sans doute : poste, date, compte d’espèces, enveloppe Santé', () => {
    const s = planReceipt(budget(), PHARMA, 'XOF', T, 'courant')
    expect(s).toMatchObject({ doubts: [], date: '2026-12-20', accountId: 'caisse', parts: [{ label: 'Pharmacie du jardin', amount: 4_650, categoryId: 'cat-pharmacie' }] }); expect(s.receipt.checked).toBe(true)
    const d = record(budget(), s); expect(line(d, 'cat-sante')).toMatchObject({ paid: 4_650, left: 60_350 }); checkDoc(d)
    expect(planReceipt(d, PHARMA, 'XOF', T, 'courant').doubts).toContain('une dépense identique existe déjà à cette date')
  })
  it('ticket mélangé : chaque achat dans son poste, total inchangé, chaque part annulable seule', () => {
    const s = planReceipt(budget(), MIXED, 'XOF', T, 'courant')
    // Entretien n'a pas d'enveloppe dans ce budget : la lessive est distinguée, et le reçu attend une validation.
    expect(Object.fromEntries(s.parts.map((p) => [p.categoryId, p.amount]))).toEqual({ 'cat-alimentation': 14_700, 'cat-entretien': 1_500, 'cat-pharmacie': 1_200 }); expect(s.doubts).toEqual(['Entretien n’a pas de montant prévu ce mois'])
    expect(Object.fromEntries(planReceipt(home(), MIXED.replace('TOTAL', 'TOTAL TTC 17 400\nTOTAL'), 'XOF', T, 'courant').parts.map((p) => [p.categoryId, p.amount]))).toEqual({ 'cat-alimentation': 14_700, 'cat-entretien': 1_500, 'cat-pharmacie': 1_200 })
    const d = record(budget(), s); expect(view(d).spent).toBe(17_400); expect(view(undoBatch(d, 'b1', D)).spent).toBe(17_400 - s.parts[1]!.amount); expect(live(d.entries).find((e) => e.categoryId === 'cat-pharmacie')!.note).toBe('Superette les palmiers')
  })
  it('articles dont la somme ne tombe pas juste : un seul poste', () => expect(planReceipt(budget(), MIXED.replace('1 200', '1 700'), 'XOF', T, 'courant').parts).toMatchObject([{ categoryId: 'cat-alimentation', amount: 17_400 }]))
  it('l’eau minérale d’un ticket va dans sa ligne, jamais dans la facture SODECI', () => expect(planReceipt(budget(), 'SUPERETTE LES PALMIERS\n24/12/2026\nEAU MINERALE 1 000\nPAIN 500\nTOTAL 1 500', 'XOF', T, 'courant').parts).toMatchObject([{ categoryId: 'cat-alimentation', amount: 500 }, { categoryId: 'cat-eau-minerale', amount: 1_000 }]))
  it('le doute attend une validation : dépassement, poste ou total incertain, date ancienne', () => {
    const doubts = (raw: string, d = budget()) => planReceipt(d, raw, 'XOF', T, 'courant').doubts.join(' ; ')
    expect(doubts('PHARMACIE DU JARDIN\n20/12/2026\nTOTAL 80 000')).toContain('dépasse ce qui reste pour Santé'); expect(doubts('ETS ZOGBO ET FILS\n20/12/2026\nTOTAL 5 000')).toContain('poste')
    expect(doubts('PHARMACIE DU JARDIN\n20/12/2026\nSIROP 3 400')).toContain('total'); expect(doubts(PHARMA.replace('20/12/2026', '20/09/2026'))).toContain('ancienne')
    expect(doubts('PHARMACIE DU JARDIN\n20/12/2026\nTOTAL 4 650')).toContain('n’est lu qu’une fois')
    for (const bad of ['2 0060', '90 OOO', '60', '3 4 650', '4 6S0']) expect(doubts('PHARMACIE DU JARDIN\n20/12/2026\nTOTAL ' + bad)).toMatch(/total/)
    expect(planReceipt(budget(), 'PHARMACIE DU JARDIN\n20/12/2026\nTOTAL 2 0060', 'XOF', T, 'courant').damaged).toBe(true)
    expect(readReceipt('PHARMACIE\nTOTAL 90 OOO FCFA', 'XOF', T).amount).toBe(90_000)
    const one = 'PHARMACIE DU JARDIN\n20/12/2026\nTOTAL A PAYER 4 650 FCFA', twice = (x: string) => planReceipt(budget(), one, 'XOF', T, 'courant', x).doubts
    expect(twice(one)).toEqual([]); expect(twice(one.replace('4 650', '4 850'))).toEqual(['deux lectures du total donnent des montants différents'])
  })
  it('facture moins chère que prévu : soldée', () => {
    const d = save(budget(), 'recurring', recurring({ title: 'CIE', categoryId: 'cat-electricite', amount: 40_000, start: '2026-12-12' }), D), s = planReceipt(d, 'CIE FACTURE COURANT\n20/12/2026\nNET A PAYER 36 500 FCFA', 'XOF', T, 'courant')
    expect(s.parts).toMatchObject([{ categoryId: 'cat-electricite', amount: 36_500 }]); expect(line(record(d, s), 'cat-electricite')).toMatchObject({ paid: 36_500, settled: true })
  })
  it('apprend d’une correction : le commerçant est rangé au bon endroit la fois suivante', () => {
    const raw = 'ETS ZOGBO ET FILS\n20/12/2026\nTOTAL 5 000\nTOTAL 5 000', s = planReceipt(budget(), raw, 'XOF', T, 'courant'); expect(s.parts[0]!.categoryId).toBe('')
    const d = savePart(budget(), { ...s.parts[0]!, categoryId: 'cat-alimentation', batch: 'x', date: s.date, accountId: 'courant' }, D)
    expect(planReceipt(d, raw.replace('20/12', '22/12'), 'XOF', T, 'courant')).toMatchObject({ doubts: [], parts: [{ categoryId: 'cat-alimentation', learned: true }] })
    const moved = savePart(d, { ...s.parts[0]!, categoryId: 'cat-sante', batch: 'y', date: s.date, accountId: 'courant' }, D, 'x'); expect(view(moved).spent).toBe(5_000); expect(train(moved).predict('Ets zogbo et fils')?.id).toBe('cat-sante')
  })
  it('lit le moyen de paiement et confirme le total par la monnaie', () => expect(readReceipt(PHARMA, 'XOF', T)).toMatchObject({ checked: true, labelled: true, means: 'especes' }))
})
