import { describe, expect, it } from 'vitest'
import { amountIn, answer, guessCategory } from '../../src/domain/assistant'
import { reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { save } from '../../src/domain/commands'
import { balance, live, remaining } from '../../src/domain/engine'
import { parseAmount } from '../../src/domain/money'
import { lastQuick, quickExtra, quickPay, quickUndo, quickView } from '../../src/domain/quick'
import { categoryMonths, monthFlows, pace } from '../../src/domain/series'
import type { Doc } from '../../src/domain/types'
import { D, entry, home, pay as payment, recurring, transfer } from './helpers'

const M = '2026-12'
const budget = (d: Doc, lines: [string, number][], month = M, income = 1_000_000) =>
  save(d, 'budgets', reviseBudget(undefined, month, 'XOF', income, lines.map(([categoryId, amount]) => ({ categoryId, amount }))), D)
const line = (d: Doc, id: string, month = M) => { const v = quickView(d, month, D.today); return [...v.lines, ...v.salaries].find((l) => l.id === id)! }
const bank = (d: Doc) => balance(d, d.accounts.find((a) => a.id === 'courant')!, D.today)
const pay = (d: Doc, id: string, amount: number) => quickPay(d, line(d, id), { month: M, amount, accountId: 'courant', date: D.today }, D)

describe('Montants écrits avec des points', () => {
  it('« 15.000 » vaut quinze mille francs, jamais quinze', () => {
    expect(parseAmount('15.000', 'XOF')).toBe(15_000); expect(parseAmount('1.250.000', 'XOF')).toBe(1_250_000); expect(parseAmount('15,000', 'XOF')).toBe(15_000)
    for (const t of ['1500,75', '15.00', '1.25.000', '1.250,000']) expect(parseAmount(t, 'XOF')).toBeNull()
    expect(parseAmount('15.000', 'CAD')).toBeNull()
  })
})

describe('Mon mois', () => {
  it('coche une enveloppe : paie le reste, un seul débit, puis s’annule', () => {
    const d0 = budget(home(), [['cat-logement', 200_000]]), before = bank(d0), d = pay(d0, 'cat-logement', 200_000)
    expect(line(d, 'cat-logement').left).toBe(0); expect(bank(d)).toBe(before - 200_000)
    const u = quickUndo(d, line(d, 'cat-logement'), M, D)
    expect(bank(u)).toBe(before); expect(live(u.entries)).toHaveLength(0); expect(checkDoc(u)).toBeTruthy()
  })
  it('règle la facture ouverte avant de créer une dépense : pas de double compte', () => {
    let d = budget(home(), [['cat-electricite', 35_000]])
    d = save(d, 'entries', entry({ id: 'cie', title: 'CIE', amount: 30_000, categoryId: 'cat-electricite', due: '2026-12-20', payments: [] }), D)
    d = pay(d, 'cat-electricite', 35_000)
    expect(remaining(d.entries.find((e) => e.id === 'cie')!)).toBe(0); expect(live(d.entries)).toHaveLength(2)
    expect(line(d, 'cat-electricite').paid).toBe(35_000)
    const u = quickUndo(d, line(d, 'cat-electricite'), M, D)
    expect(live(u.entries)).toHaveLength(1); expect(remaining(u.entries.find((e) => e.id === 'cie')!)).toBe(30_000)
  })
  it('confirme l’échéance récurrente au lieu d’en laisser une seconde à payer', () => {
    let d = budget(home(), [['cat-electricite', 30_000]])
    d = save(d, 'recurring', recurring({ id: 'r', amount: 30_000, categoryId: 'cat-electricite', start: '2026-12-15' }), D)
    d = pay(d, 'cat-electricite', 30_000)
    expect(live(d.entries)).toHaveLength(1); expect(d.entries[0]!.occurrence).toBe('2026-12-15')
  })
  it('deux paies dans le mois : la ligne additionne et règle les deux échéances', () => {
    let d = save(home(), 'recurring', recurring({ id: 's', kind: 'revenu', amount: 100_000, categoryId: 'rev-1', memberId: 'mem-1', start: '2026-12-01', frequency: 'perso', every: 14, unit: 'jours', end: '2026-12-20' }), D)
    expect(line(d, 'salaire-mem-1').planned).toBe(200_000)
    d = pay(d, 'salaire-mem-1', 200_000)
    expect(line(d, 'salaire-mem-1').left).toBe(0); expect(live(d.entries)).toHaveLength(2)
  })
  it('sans budget : aucune prévision ; budget repris au premier paiement seulement', () => {
    expect(quickView(home(), M, D.today).forecast).toBeNull()
    let d = budget(home(), [['cat-eau', 15_000]])
    d = { ...d, budgets: d.budgets.map((b) => ({ ...b, month: '2026-11' })) }
    expect(quickView(d, M, D.today).budget).toBe('repris'); expect(d.budgets).toHaveLength(1)
    d = pay(d, 'cat-eau', 15_000)
    expect(quickView(d, M, D.today).budget).toBe('propre'); expect(d.budgets).toHaveLength(2)
  })
  it('solde et prévision : virement vers l’épargne déduit, revenu supérieur au prévu pris en compte', () => {
    let d = budget(home(), [['cat-eau', 15_000]], M, 100_000)
    d = save(d, 'entries', entry({ kind: 'revenu', categoryId: 'rev-1', amount: 120_000, payments: [payment(120_000)] }), D)
    d = save(d, 'transfers', transfer({ sent: 40_000, received: 40_000 }), D)
    const v = quickView(d, M, D.today)
    expect(v.balance).toBe(80_000); expect(v.forecast).toBe(120_000 - 15_000 - 40_000)
  })
  it('dépense non prévue : motif obligatoire, comptée une fois', () => {
    const x = { month: M, amount: 9_000, accountId: 'courant', date: D.today, categoryId: 'cat-imprevus' }
    expect(() => quickExtra(home(), { ...x, reason: ' ' }, D)).toThrow('motif')
    const v = quickView(quickExtra(home(), { ...x, reason: 'Frigo' }, D), M, D.today)
    expect(v.unplanned).toMatchObject([{ title: 'Frigo', amount: 9_000 }]); expect(v.spent).toBe(9_000)
  })
  it('une dépense saisie autrement ne s’annule pas d’un geste', () => {
    const d = save(budget(home(), [['cat-eau', 10_000]]), 'entries', entry({ categoryId: 'cat-eau', payments: [payment(10_000)] }), D)
    expect(lastQuick(d, line(d, 'cat-eau'), M)).toBeNull(); expect(() => quickUndo(d, line(d, 'cat-eau'), M, D)).toThrow()
  })
  it('notes du mois : acceptées, contrôlées, sans modifier les budgets à l’ouverture', () => {
    const d = { ...budget(home(), [['cat-sante', 40_000]]), monthNotes: { [M]: 'Reçu pharmacie' } }
    const back = checkDoc(JSON.parse(JSON.stringify(d)))
    expect(back.monthNotes).toEqual(d.monthNotes); expect(back.budgets[0]!.lines[0]!.revised).toBe(40_000)
    expect(() => checkDoc({ ...d, monthNotes: { decembre: 'x' } })).toThrow('notes')
  })
})

describe('Assistant local', () => {
  const d = budget(home(), [['cat-alimentation', 145_000], ['cat-loisirs', 40_000]]), v = quickView(d, M, D.today)
  it('lit le bon montant', () => {
    for (const [t, n] of [['2 poulets 8000', 8_000], ['Courses 15.000', 15_000], ['courses 15 000 F', 15_000], ['taxi 2 mille', 2_000], ['loyer 150k', 150_000], ['bonjour', null]] as const) expect(amountIn(t, 'XOF')).toBe(n)
    expect(amountIn('courses 85,25', 'CAD')).toBe(8_525)
  })
  it('reconnaît le poste ou le demande, sans deviner au hasard', () => {
    expect(guessCategory(d, 'Taxi 2000')).toBe('cat-transport'); expect(guessCategory(d, '2 poulets 8000')).toBe('cat-alimentation'); expect(guessCategory(d, 'combien il me reste en poche')).toBeNull()
    expect(answer(d, v, 'truc bizarre 5000')).toMatchObject({ choose: 5_000 }); expect(answer(d, v, 'combien il me reste en poche').text).toContain('Solde des mouvements')
  })
})

describe('Séries des graphiques', () => {
  let d = budget(home(), [['cat-alimentation', 100_000]])
  d = save(d, 'entries', entry({ categoryId: 'cat-marche', amount: 30_000, payments: [payment(30_000)] }), D)
  it('flux et poste : sous-catégories comprises, enveloppe du mois', () => {
    expect(monthFlows(d, ['2026-11', M], D.today).map((x) => x.spent)).toEqual([0, 30_000])
    expect(categoryMonths(d, 'cat-alimentation', ['2026-11', M], D.today)).toEqual([{ month: '2026-11', spent: 0, budget: null }, { month: M, spent: 30_000, budget: 100_000 }])
  })
  it('rythme : cumul jusqu’à aujourd’hui, rien d’inventé ensuite', () => {
    const p = pace(d, M, D.today)
    expect(p.budget).toBe(100_000); expect(p.days).toHaveLength(31); expect(p.days.find((x) => x.date === '2026-12-09')!.spent).toBe(0); expect(p.days.find((x) => x.date === D.today)!.spent).toBe(30_000)
    expect(p.days.filter((x) => x.date > D.today).every((x) => x.spent === null)).toBe(true); expect(p.days[0]!.before).toBeNull()
  })
})
