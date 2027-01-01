import { describe, expect, it } from 'vitest'
import { canAfford } from '../../src/domain/afford'
import { closureOf, findBudget, reviseBudget } from '../../src/domain/budget'
import { adjustCheck, checkView, gapOf, hints, recordCheck } from '../../src/domain/checks'
import { checkDoc } from '../../src/domain/check'
import { remove, save, setSettings } from '../../src/domain/commands'
import { journalCsv } from '../../src/domain/csv'
import { emptyDoc } from '../../src/domain/defaults'
import { balance, flows, live } from '../../src/domain/engine'
import { insights } from '../../src/domain/insights'
import { journal } from '../../src/domain/journal'
import { keepNewer, merge } from '../../src/domain/merge'
import { closeMonth, reopenMonth } from '../../src/domain/pots'
import { budgetChanges, budgetLines, pilot } from '../../src/domain/pilot'
import { quickExtra, quickPay, quickReal, quickUndo, quickView, tickRecap } from '../../src/domain/quick'
import { monthReport } from '../../src/domain/report'
import { average, compare, monthsOf, period } from '../../src/domain/review'
import { upkeep } from '../../src/domain/upkeep'
import { addMineral, awaitsMineral, awaitsWater, splitWater, WATER } from '../../src/domain/water'
import { rebuildSavings, savingsMonth, setSavingPlan, spendSavings, withdrawals, withdrawSavings, type Withdraw } from '../../src/domain/withdrawals'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home, pay, recurring, transfer } from './helpers'

const M = '2026-12', T = '2026-12-25'
const plan = (d: Doc, lines: Record<string, number>, month = M, c = D) => save(d, 'budgets', reviseBudget(findBudget(d, month, 'XOF'), month, 'XOF', 0, Object.entries(lines).map(([categoryId, amount]) => ({ categoryId, amount }))), c)
const line = (d: Doc, id: string, month = M, today = T) => quickView(d, month, today).lines.find((l) => l.id === id)!
const tick = (d: Doc, id: string, amount?: number, o: object = {}) => quickPay(d, line(d, id), { month: M, amount: amount ?? line(d, id).left, accountId: 'courant', date: T, ...o }, D)
const old = (d: Doc): Doc => ({ ...d, settings: (({ waterStart: _w, ...s }) => s)(d.settings), categories: d.categories.filter((c) => c.id !== 'cat-eau-minerale').map((c) => (c.id === 'cat-eau' ? { ...c, name: 'SODECI / Eau' } : c)) })
const bal = (d: Doc, id: string, day = T) => balance(d, d.accounts.find((a) => a.id === id)!, day)
const grave = (fn: () => unknown, re: RegExp) => { let m = ''; try { fn() } catch (e) { m = Object.values((e as { errors: Record<string, string> }).errors).join(' ') } expect(m).toMatch(re) }

describe('cases cochées', () => {
  const four = () => plan(home(), { 'cat-logement': 150_000, 'cat-eau': 20_000, 'cat-eau-minerale': 20_000, 'cat-electricite': 30_000, 'cat-alimentation': 280_000 })
  const ids = ['cat-logement', 'cat-eau', 'cat-eau-minerale', 'cat-electricite']
  it('l’exemple du cahier : 220 000 cochés sur 500 000', () => {
    let d = four()
    for (const i of ids) d = tick(d, i)
    expect(tickRecap(quickView(d, M, T))).toMatchObject({ planned: 500_000, ticked: 220_000, paid: 220_000, left: 280_000, percent: 44, done: 4, open: 1, over: 0, saved: 0, unspent: 280_000 })
  })
  it('SODECI réglée 17 500 : l’économie n’est pas une dette', () => {
    let d = four()
    for (const i of ids) d = i === 'cat-eau' ? tick(d, i, 17_500, { final: true }) : tick(d, i)
    expect(tickRecap(quickView(d, M, T))).toMatchObject({ ticked: 220_000, paid: 217_500, saved: 2_500, left: 280_000, unspent: 282_500 })
  })
  it('partiel, second versement, décochage et dépassement', () => {
    let d = tick(four(), 'cat-logement', 50_000)
    expect(tickRecap(quickView(d, M, T))).toMatchObject({ done: 0, partial: 1, paidPartial: 50_000, ticked: 0, paid: 50_000, left: 450_000 })
    d = tick(d, 'cat-logement')
    expect(tickRecap(quickView(d, M, T))).toMatchObject({ done: 1, partial: 0, ticked: 150_000, paid: 150_000 })
    d = quickUndo(quickUndo(d, line(d, 'cat-logement'), M, D), line(d, 'cat-logement'), M, D)
    expect(tickRecap(quickView(d, M, T))).toMatchObject({ done: 0, paid: 0, left: 500_000 })
    d = quickReal(d, line(d, 'cat-electricite'), { month: M, amount: 41_000, accountId: 'courant', date: T, total: true, final: true }, D)
    expect(tickRecap(quickView(d, M, T))).toMatchObject({ ticked: 30_000, paid: 41_000, over: 11_000, overCount: 1 })
    d = quickReal(d, line(d, 'cat-electricite'), { month: M, amount: 29_000, accountId: 'courant', date: T, total: true, final: true }, D)
    expect(tickRecap(quickView(d, M, T))).toMatchObject({ paid: 29_000, over: 0, saved: 1_000 })
    expect(bal(d, 'courant')).toBe(471_000)
  })
})

describe('SODECI et eau minérale', () => {
  const before = () => {
    let d = plan(plan(old(home()), { 'cat-eau': 31_000, 'cat-electricite': 30_000 }), { 'cat-eau': 31_000 }, '2027-01')
    d = { ...d, budgets: [...d.budgets, { ...d.budgets[0]!, id: 'nov', month: '2026-11' }] }
    return save(d, 'entries', entry({ title: 'Facture', categoryId: 'cat-eau', amount: 9_000, payments: [pay(9_000)] }), D)
  }
  it('deux lignes séparées, paiements et mois passés intacts, sans doublon au second passage', () => {
    const d = before(), r = splitWater(d, D), x = r.doc
    for (const m of [M, '2027-01']) { const l = findBudget(x, m, 'XOF')!.lines; expect(l.filter((k) => ['cat-eau', 'cat-eau-minerale'].includes(k.categoryId)).map((k) => k.revised)).toEqual([WATER, WATER]) }
    expect(findBudget(x, '2026-11', 'XOF')).toEqual(findBudget(d, '2026-11', 'XOF'))
    expect(x.entries).toEqual(d.entries)
    expect(live(x.categories).filter((c) => /eau|sodeci/i.test(c.name) && c.id !== 'cat-ca-eau').map((c) => c.name).sort()).toEqual(['Eau minérale', 'SODECI'])
    expect(line(x, 'cat-eau')).toMatchObject({ planned: 20_000, paid: 9_000, left: 11_000 })
    expect(splitWater(x, D).doc).toBe(x)
    expect(upkeep(x, D).doc.categories.length).toBe(x.categories.length)
    expect(findBudget(x, M, 'XOF')!.changes!.filter((c) => c.reason)).toHaveLength(2)
    checkDoc(x)
  })
  it('un choix ultérieur du foyer n’est jamais repris', () => {
    const x = splitWater(before(), D).doc, y = plan(x, { 'cat-eau': 25_000 }), z = upkeep(y, D).doc
    expect(awaitsWater(y)).toBe(false)
    expect(findBudget(z, M, 'XOF')!.lines.find((l) => l.categoryId === 'cat-eau')!.revised).toBe(25_000)
  })
  it('une ligne du foyer déjà nommée eau minérale est réutilisée', () => {
    let d = before()
    d = save(d, 'categories', { id: 'perso', name: 'Eau en bouteille', kind: 'depense', nature: 'variable', obligatory: false, archived: false }, D)
    d = plan(d, { 'cat-eau': 31_000, perso: 12_000 })
    const x = splitWater(d, D).doc
    expect(x.categories.some((c) => c.id === 'cat-eau-minerale')).toBe(false)
    expect(line(x, 'perso').planned).toBe(20_000)
  })
  it('échéance régulière suivie : 20 000 à partir de ce mois, sans toucher une facture payée', () => {
    let d = save(before(), 'recurring', recurring({ id: 'r-eau', title: 'SODECI / Eau', categoryId: 'cat-eau', amount: 31_000, start: '2026-11-28' }), D)
    d = splitWater(d, D).doc
    const r = d.recurring.find((x) => x.id === 'r-eau')!
    expect(r).toMatchObject({ amount: 20_000, title: 'SODECI' })
    expect(r.former?.at(-1)?.amount).toBe(31_000)
  })
  it('mois en cours clôturé : les deux lignes partent du mois suivant', () => {
    const d = closeMonth(before(), { month: M, fromId: 'courant', amount: 0, released: [] }, D), x = splitWater(d, D).doc
    expect(findBudget(x, M, 'XOF')!.lines).toEqual(findBudget(d, M, 'XOF')!.lines)
    expect(findBudget(x, '2027-01', 'XOF')!.lines).toHaveLength(2)
  })
})

describe('budget initial et révisé', () => {
  it('un changement garde l’ancien, le nouveau, la date et le motif, sans cacher le dépassement', () => {
    let d = tick(plan(home(), { 'cat-eau': 20_000 }), 'cat-eau')
    d = tick(d, 'cat-eau', 8_000)
    d = plan(d, { 'cat-eau': 30_000 }, M, { ...D, reason: 'Fuite réparée' })
    const b = findBudget(d, M, 'XOF')!, l = budgetLines(d, quickView(d, M, T))[0]!
    expect(budgetChanges(b)[0]).toMatchObject({ categoryId: 'cat-eau', from: 20_000, to: 30_000, reason: 'Fuite réparée', at: D.now })
    expect(b.lines[0]).toMatchObject({ initial: 20_000, revised: 30_000 })
    expect(l).toMatchObject({ initial: 20_000, revised: 30_000, actual: 28_000, hidden: 8_000, gap: -2_000 })
    expect(insights(d, pilot(d, M, T), T).some((i) => i.id === 'hidcat-eau')).toBe(true)
  })
  it('une dépense non prévue compte dans le réel, pas dans le budget initial', () => {
    const d = quickExtra(plan(home(), { 'cat-eau': 20_000 }), { month: M, amount: 5_000, accountId: 'courant', date: T, categoryId: 'cat-sante', reason: 'Pharmacie' }, D), p = pilot(d, M, T)
    expect(p).toMatchObject({ initial: 20_000, revised: 20_000, spent: 5_000, unplanned: 5_000, cash: 545_000 })
  })
  it('budget nul ou absent : aucun taux inventé', () => {
    expect(pilot(home(), M, T)).toMatchObject({ rate: null, revised: 0, initial: 0 })
    const d = save(home(), 'entries', entry({ payments: [pay(10_000)] }), D)
    expect(pilot(d, M, T).rate).toBeNull()
  })
})

const w = (o: Partial<Withdraw>): Withdraw => ({ op: 'a', fromId: 'epargne', toId: 'courant', amount: 10_000, fees: 0, date: T, reason: 'Ordonnance', categoryId: 'cat-sante', destination: 'Pharmacie', note: '', rebuild: false, rebuildBy: '', ...o })
/** Épargne à 500 000 au 1er décembre, objectif 200 000, 200 000 versés. */
const example = () => {
  let d = save(home(), 'transfers', transfer({ date: '2026-11-05', sent: 400_000, received: 400_000 }), D)
  d = save(d, 'entries', entry({ kind: 'revenu', title: 'Prime', categoryId: 'rev-1', amount: 600_000, date: '2026-12-01', payments: [pay(600_000, { date: '2026-12-01' })] }), D)
  d = setSavingPlan(plan(d, { 'cat-sante': 60_000 }), M, { goal: 200_000, planned: 200_000 }, D)
  return save(d, 'transfers', transfer({ date: '2026-12-02', sent: 200_000, received: 200_000 }), D)
}
describe('épargne', () => {
  it('l’exemple du cahier : 130 000 nets, 630 000 cumulés, 65 %', () => {
    let d = example()
    for (const [op, amount, rebuild] of [['a', 35_000, true], ['b', 25_000, true], ['c', 10_000, false]] as const) d = withdrawSavings(d, w({ op, amount, rebuild, rebuildBy: rebuild ? '2027-01-31' : '' }), D)
    expect(savingsMonth(d, M, T)).toMatchObject({ opening: 500_000, goal: 200_000, deposits: 200_000, withdrawn: 70_000, net: 130_000, closing: 630_000, rate: 65, toRebuild: 60_000, other: 0, left: 70_000 })
    expect(withdrawals(d).map((x) => [x.before, x.after])).toContainEqual([700_000, 665_000])
    expect(flows(d).filter((f) => f.kind === 'depense')).toHaveLength(0)
    expect(withdrawSavings(d, w({ op: 'a', amount: 35_000 }), D)).toBe(d)
    d = rebuildSavings(d, { op: 'r', withdrawalId: 'ret-a', fromId: 'courant', amount: 20_000, date: T }, D)
    expect(savingsMonth(d, M, T)).toMatchObject({ toRebuild: 40_000, rebuilt: 20_000, deposits: 220_000 })
    grave(() => rebuildSavings(d, { op: 's', withdrawalId: 'ret-a', fromId: 'courant', amount: 20_000, date: T }, D), /dépasse/)
    checkDoc(d)
  })
  it('motif, destination et solde obligatoires', () => {
    const d = example()
    grave(() => withdrawSavings(d, w({ reason: ' ', destination: '' }), D), /pourquoi.*où va/)
    grave(() => withdrawSavings(d, w({ amount: 700_001 }), D), /dépasse/)
    grave(() => withdrawSavings(d, w({ rebuild: true }), D), /date/)
    grave(() => save(d, 'transfers', transfer({ fromId: 'epargne', toId: 'courant', sent: 700_001, received: 700_001, date: T }), D), /pas assez/)
    grave(() => save(d, 'entries', entry({ amount: 800_000, date: T, payments: [pay(800_000, { accountId: 'epargne', date: T })] }), D), /pas assez/)
  })
  it('dépense payée par l’épargne : un retrait, une dépense, comptée une fois', () => {
    const d0 = example(), x = { title: 'Ordonnance', memberId: 'mem-commun', unplanned: true }, d = spendSavings(d0, w({ amount: 30_000 }), x, D)
    expect(spendSavings(d, w({ amount: 30_000 }), x, D)).toBe(d)
    expect(quickView(d, M, T).spent).toBe(30_000)
    expect(bal(d, 'courant')).toBe(bal(d0, 'courant')); expect(bal(d, 'epargne')).toBe(bal(d0, 'epargne') - 30_000)
    expect(withdrawals(d)[0]).toMatchObject({ spent: 30_000, unspent: 0 })
    expect(d.entries.find((e) => e.withdrawalId)).toMatchObject({ source: 'epargne-mois', beneficiary: 'Pharmacie' })
  })
  it('retrait utilisé en partie : le reste est connu et reste sur le compte', () => {
    let d = withdrawSavings(example(), w({ amount: 30_000 }), D)
    d = save(d, 'entries', entry({ amount: 18_000, categoryId: 'cat-sante', date: T, withdrawalId: 'ret-a', payments: [pay(18_000, { date: T })] }), D)
    expect(withdrawals(d)[0]).toMatchObject({ spent: 18_000, unspent: 12_000 })
    expect(savingsMonth(d, M, T).spent).toBe(18_000)
  })
  it('l’objectif est repris le mois suivant et le cumul passe l’année', () => {
    const d = example(), s = savingsMonth(d, '2027-01', '2027-01-10')
    expect(s).toMatchObject({ goal: 200_000, opening: 700_000, deposits: 0, closing: 700_000, yearStart: 700_000 })
  })
})

describe('rapprochement', () => {
  const d0 = () => save(save(home(), 'entries', entry({ id: 'x', title: 'Gaz', amount: 7_500, date: '2026-12-24' }), D), 'entries', entry({ id: 'y', title: 'Taxi', amount: 4_500, date: '2026-12-20', payments: [pay(4_500, { date: '2026-12-20' })] }), D)
  it('écart calculé, piste proposée, disparu quand l’opération oubliée est saisie', () => {
    let d = recordCheck(d0(), { accountId: 'courant', date: T, real: 488_000, note: '' }, D)
    const c = d.checks[0]!
    expect(gapOf(d, c)).toBe(-7_500)
    expect(hints(d, c, T)[0]!.text).toMatch(/Gaz/)
    expect(checkView(d, M, T)).toMatchObject({ unexplained: 7_500, net: -7_500, checked: 1, done: false })
    expect(d.entries.every((e) => e.id === 'x' || e.id === 'y')).toBe(true); expect(bal(d, 'courant')).toBe(495_500)
    d = save(d, 'entries', { ...d.entries.find((e) => e.id === 'x')!, payments: [pay(7_500, { date: '2026-12-24' })] }, D)
    expect(checkView(d, M, T)).toMatchObject({ unexplained: 0 })
  })
  it('deux écarts opposés ne se cachent pas, et sont signalés comme un virement oublié', () => {
    let d = recordCheck(home(), { accountId: 'courant', date: T, real: 490_000, note: '' }, D)
    d = recordCheck(d, { accountId: 'caisse', date: T, real: 60_000, note: '' }, D)
    expect(checkView(d, M, T)).toMatchObject({ net: 0, unexplained: 20_000 })
    expect(hints(d, d.checks[0]!, T).some((h) => /écart inverse/.test(h.text))).toBe(true)
  })
  it('chiffres inversés et doublon', () => {
    const d = recordCheck(d0(), { accountId: 'courant', date: T, real: 494_600, note: '' }, D)
    expect(hints(d, d.checks[0]!, T).some((h) => /inversés/.test(h.text))).toBe(true)
    let e = d0(); e = save(e, 'entries', entry({ title: 'Taxi', amount: 4_500, date: '2026-12-21', payments: [pay(4_500, { date: '2026-12-21' })] }), D)
    e = recordCheck(e, { accountId: 'courant', date: T, real: 495_500, note: '' }, D)
    expect(hints(e, e.checks[0]!, T).some((h) => /double/.test(h.text))).toBe(true)
  })
  it('l’ajustement est motivé, historisé, et n’est jamais une dépense', () => {
    let d = recordCheck(home(), { accountId: 'courant', date: T, real: 499_000, note: '' }, D)
    grave(() => adjustCheck(d, d.checks[0]!.id, ' ', D), /motif/)
    d = adjustCheck(d, d.checks[0]!.id, 'Frais de tenue non détaillés', D)
    expect(checkView(d, M, T)).toMatchObject({ unexplained: 0 }); expect(quickView(d, M, T).spent).toBe(0); expect(d.adjustments[0]!.history).toHaveLength(1)
    grave(() => adjustCheck(d, d.checks[0]!.id, 'encore', D), /plus d’écart/)
  })
})

describe('simulateur', () => {
  const base = () => setSavingPlan(plan(home(), { 'cat-logement': 150_000, 'cat-alimentation': 100_000 }), M, { goal: 50_000, planned: 50_000 }, D)
  it('les chiffres du cahier, sans rien modifier', () => {
    const d = base(), copy = JSON.stringify(d), a = canAfford(d, { amount: 100_000, date: T, accountId: 'courant' }, T)!
    // 550 000 présents, 250 000 d'engagements, 50 000 d'épargne à faire.
    expect(a).toMatchObject({ verdict: 'oui', account: { before: 500_000, after: 400_000 }, commitments: { before: 250_000, short: 0 }, saving: { short: 0 }, most: 250_000, daily: { before: 50_000, after: 35_714, days: 7 }, end: { before: 300_000, after: 200_000, risk: 'faible' } })
    expect(JSON.stringify(d)).toBe(copy)
  })
  it('prudence quand l’épargne est touchée, non quand les engagements ne tiennent plus', () => {
    const d = base()
    expect(canAfford(d, { amount: 280_000, date: T, accountId: 'courant' }, T)).toMatchObject({ verdict: 'prudence', saving: { short: 30_000 } })
    expect(canAfford(d, { amount: 350_000, date: T, accountId: 'courant' }, T)).toMatchObject({ verdict: 'non', commitments: { short: 50_000 }, end: { risk: 'élevé' } })
    expect(canAfford(d, { amount: 600_000, date: T, accountId: 'courant' }, T)).toMatchObject({ verdict: 'non' })
  })
  it('une dépense déjà prévue ne retire rien de plus au mois', () => {
    expect(canAfford(base(), { amount: 80_000, date: T, accountId: 'courant', categoryId: 'cat-alimentation' }, T)).toMatchObject({ covered: 80_000, end: { before: 300_000, after: 300_000 }, commitments: { before: 250_000, after: 170_000 } })
  })
  it('par l’épargne : le compte courant ne bouge pas', () => {
    expect(canAfford(base(), { amount: 60_000, date: T, accountId: 'epargne' }, T)).toMatchObject({ account: { before: 100_000, after: 40_000, saving: true }, end: { before: 300_000, after: 300_000 }, saving: { net: -60_000 } })
  })
})

describe('mois, clôture et rapport', () => {
  const full = () => { let d = tick(plan(home(), { 'cat-eau': 20_000, 'cat-alimentation': 100_000 }), 'cat-eau'); d = quickExtra(d, { month: M, amount: 15_000, accountId: 'courant', date: T, categoryId: 'cat-sante', reason: 'Pharmacie' }, D); return d }
  it('la clôture garde un rapport, protège le mois, et la réouverture laisse une trace', () => {
    const d = closeMonth(full(), { month: M, fromId: 'courant', amount: 30_000, released: ['cat-alimentation'] }, D), r = monthReport(d, M, T)
    expect(r).toMatchObject({ closed: true, drift: [] }); expect(r.frozen!.figures).toMatchObject({ spent: 35_000, revised: 120_000, unplanned: 15_000, initial: 120_000 })
    grave(() => save(d, 'entries', entry({ payments: [pay(1_000)], amount: 1_000 }), D), /clôturé/)
    grave(() => remove(d, 'entries', d.entries[0]!.id, D), /clôturé/)
    let o = reopenMonth(d, M, { ...D, now: '2026-12-26T08:00:00.000Z' }, 'Reçu oublié')
    expect(closureOf(o, M)).toBeUndefined()
    expect(findBudget(o, M, 'XOF')!.log!.map((l) => [l.action, l.reason])).toEqual([['clôture', ''], ['réouverture', 'Reçu oublié']])
    o = save(o, 'entries', entry({ amount: 2_000, date: T, payments: [pay(2_000, { date: T })] }), D)
    expect(monthReport(o, M, T).drift.find((x) => x.name === 'Dépenses réelles')).toMatchObject({ was: 35_000, is: 37_000 })
    checkDoc(o)
  })
  it('décembre vers janvier : montants repris, paiements non, historique gardé', () => {
    const d = full(), v = quickView(d, '2027-01', '2027-01-02')
    expect(v).toMatchObject({ planned: 120_000, spent: 0 }); expect(quickView(d, M, '2027-01-02').spent).toBe(35_000)
    expect(pilot(d, '2027-01', '2027-01-02').cashStart).toBe(515_000)
    expect(pilot(d, M, '2027-01-02')).toMatchObject({ phase: 'passé', cash: 515_000, end: null })
  })
  it('comparaison de deux mois, moyenne, trimestre', () => {
    let d = full(); d = save(d, 'entries', entry({ amount: 50_000, date: '2026-11-10', categoryId: 'cat-sante', payments: [pay(50_000, { date: '2026-11-10' })] }), D)
    const a = period(d, [M], T), b = period(d, ['2026-11'], T), c = compare(d, a, b, '')
    expect(c.cats[0]).toMatchObject({ categoryId: 'cat-sante', a: 15_000, b: 50_000, gap: -35_000 })
    expect(monthsOf(d, M, 'trimestre', T)).toEqual(['2026-11', M]); expect(average(period(d, ['2026-11', M], T)).spent).toBe(42_500)
  })
  it('les totaux du tableau de bord égalent le détail du registre', () => {
    const d = full(), p = pilot(d, M, T), rows = journal(d, { month: M, type: 'Dépense' })
    expect(rows.reduce((n, r) => n + r.paid - (r.refunded ?? 0), 0)).toBe(p.spent)
    expect(journal(d, { month: M, unplanned: '1' })).toHaveLength(1)
  })
  it('mois budgétaire différent du paiement : le budget suit le choix, le compte suit la date', () => {
    const d = save(plan(home(), { 'cat-eau': 20_000 }, '2027-01'), 'entries', entry({ amount: 9_000, categoryId: 'cat-eau', budgetMonth: '2027-01', date: T, payments: [pay(9_000, { date: T })] }), D)
    expect(quickView(d, M, T).spent).toBe(0); expect(line(d, 'cat-eau', '2027-01').paid).toBe(9_000); expect(bal(d, 'courant')).toBe(491_000)
  })
})

describe('registre, export et partage', () => {
  it('recherche par motif, bénéficiaire, montant et source ; export complet', () => {
    let d = save(home(), 'entries', entry({ title: 'Achat', amount: 12_000, reason: 'Anniversaire', beneficiary: 'Boutique du coin', source: 'report', payments: [pay(12_000)] }), D)
    d = save(d, 'entries', entry({ title: 'Autre', amount: 3_000 }), D)
    expect(journal(d, { text: 'anniv' })).toHaveLength(1); expect(journal(d, { text: 'boutique' })).toHaveLength(1)
    expect(journal(d, { min: '10 000' })).toHaveLength(1); expect(journal(d, { max: '5000' })).toHaveLength(1); expect(journal(d, { source: 'report' })).toHaveLength(1)
    const csv = journalCsv(journal(d))
    expect(csv).toMatch(/Anniversaire;Boutique du coin;Virement;Solde reporté/); expect(csv.split('\r\n')[0]!.split(';')).toHaveLength(22)
  })
  it('un appareil resté en 7.1 n’efface ni motif, ni retrait, ni suivi du budget', () => {
    let d = withdrawSavings(example(), w({}), D)
    d = save(d, 'entries', entry({ id: 'k', reason: 'Urgent', payments: [pay(10_000)] }), D)
    d = plan(d, { 'cat-sante': 70_000 }, M, { ...D, reason: 'Traitement' })
    const lost = { ...d, entries: d.entries.map(({ reason: _r, ...e }) => ({ ...e, updatedAt: '2026-12-26T00:00:00.000Z' })), transfers: d.transfers.map(({ use: _u, ...t }) => ({ ...t, updatedAt: '2026-12-26T00:00:00.000Z' })), budgets: d.budgets.map(({ changes: _c, saving: _s, ...b }) => ({ ...b, updatedAt: '2026-12-26T00:00:00.000Z' })) } as Doc
    const back = keepNewer(lost, d, '2026-12-26T01:00:00.000Z').doc
    expect(back.entries.find((e) => e.id === 'k')!.reason).toBe('Urgent'); expect(back.transfers.find((t) => t.id === 'ret-a')!.use!.reason).toBe('Ordonnance')
    expect(findBudget(back, M, 'XOF')).toMatchObject({ saving: { goal: 200_000 } }); expect(findBudget(back, M, 'XOF')!.changes!.length).toBeGreaterThan(0)
  })
  it('deux appareils migrés chacun de leur côté : une seule ligne de chaque', () => {
    const d = plan(old(home()), { 'cat-eau': 31_000 }), a = splitWater(d, { ...D, now: '2026-12-25T13:00:00.000Z' }).doc, b = splitWater(d, { ...D, now: '2026-12-25T14:00:00.000Z' }).doc, m = merge(d, a, b, '2026-12-25T15:00:00.000Z').doc
    expect(live((m as Doc).categories).filter((c) => c.name === 'Eau minérale')).toHaveLength(1)
    expect(findBudget(m, M, 'XOF')!.lines.map((l) => l.revised)).toEqual([20_000, 20_000])
    checkDoc(m)
  })
  it('un budget d’avant la 8.0 s’ouvre, et rien ne se duplique après plusieurs ouvertures', () => {
    const { checks: _c, reports: _r, ...d } = plan(old(home()), { 'cat-eau': 31_000 }), x = checkDoc(d as Doc)
    let y = upkeep(x, D).doc; const z = y
    for (let i = 0; i < 3; i++) y = upkeep(checkDoc(JSON.parse(JSON.stringify(y))), D).doc
    expect(y).toEqual(JSON.parse(JSON.stringify(z)))
  })
  it('un budget neuf a déjà ses deux lignes', () => { expect(emptyDoc().settings.waterStart).toBe(true); expect(setSettings(emptyDoc(), {}).settings.waterStart).toBe(true); expect(at(T).today).toBe(T) })
})

describe('eau minérale absente du budget', () => {
  const bare = (d: Doc): Doc => ({ ...d, settings: (({ mineralStart: _m, ...x }) => x)(d.settings) })
  const amounts = (d: Doc, month = M) => findBudget(d, month, 'XOF')!.lines.map((l) => [d.categories.find((c) => c.id === l.categoryId)!.name, l.revised])
  const base = () => bare(plan(home(), { 'cat-logement': 150_000, 'cat-eau': 12_000, 'cat-electricite': 30_000 }))
  it('ajoutée une seule fois, à côté de SODECI, sans toucher au reste', () => {
    const { doc, notes } = upkeep(base(), D)
    expect(amounts(doc).filter(([n]) => n !== 'Santé')).toEqual([['Logement / Loyer', 150_000], ['SODECI', 12_000], ['Eau minérale', WATER], ['Électricité', 30_000]])
    expect(notes.join(' ')).toContain('Eau minérale')
    expect(awaitsMineral(doc)).toBe(false)
    expect(addMineral(doc, D).doc).toBe(doc)
  })
  it('un montant déjà choisi reste, même sous un nom proche', () => {
    let d = save(home(), 'categories', { id: 'eau-b', name: 'Bonbonnes d’eau', kind: 'depense', nature: 'variable', obligatory: false, archived: false }, D)
    d = bare(plan(d, { 'eau-b': 15_000 }))
    const r = addMineral(d, D)
    expect(r.added).toBe(false)
    expect(amounts(r.doc)).toEqual([['Bonbonnes d’eau', 15_000]])
  })
  it('mois préparé complété, mois clôturé et mois passés inchangés, retrait respecté ensuite', () => {
    let d = plan(base(), { 'cat-eau': 20_000 }, '2026-11', at('2026-11-10'))
    d = plan(d, { 'cat-eau': 20_000 }, '2027-01')
    const r = addMineral(d, D).doc
    expect(amounts(r, '2026-11')).toHaveLength(1)
    expect(amounts(r, '2027-01')).toEqual([['SODECI', 20_000], ['Eau minérale', WATER]])
    const cut = plan(r, { 'cat-eau': 20_000 }, M)
    expect(amounts(upkeep(cut, D).doc).some(([n]) => n === 'Eau minérale')).toBe(false)
  })
  it('un poste archivé du même nom ressort au lieu de bloquer la mise à jour', () => {
    let d = old(home())
    d = save(d, 'categories', { id: 'em', name: 'Eau minérale', kind: 'depense', nature: 'variable', obligatory: false, archived: true }, D)
    d = bare(plan(d, { 'cat-eau': 20_000 }))
    const r = upkeep(d, D).doc
    expect(amounts(r).filter(([n]) => n === 'Eau minérale')).toEqual([['Eau minérale', WATER]])
    expect(r.categories.find((c) => c.id === 'em')!.archived).toBe(false)
  })
  it('un budget écarté à la fusion ne fait pas disparaître la ligne', () => {
    const b = base(), mine = addMineral(b, D).doc, theirs = plan(b, { 'cat-logement': 160_000, 'cat-eau': 12_000 }, M, { ...D, now: '2026-12-25T18:00:00.000Z' })
    const m = merge(b, mine, theirs, '2026-12-25T19:00:00.000Z').doc
    expect(awaitsMineral(m)).toBe(true)
    expect(amounts(upkeep(m, D).doc).filter(([n]) => n === 'Eau minérale')).toHaveLength(1)
  })
  it('décembre 2026 la reçoit aussi, ouvert ou clôturé, sans changer paiements, versements ni soldes', () => {
    const J = at('2027-01-04')
    let d = tick(base(), 'cat-logement')
    for (const shut of [false, true]) {
      const x = shut ? closeMonth(d, { month: M, fromId: 'courant', amount: 5_000, released: ['cat-electricite'] }, J) : d
      const r = upkeep(x, J).doc
      expect(amounts(r).filter(([n]) => n === 'Eau minérale')).toEqual([['Eau minérale', WATER]])
      expect(amounts(r, '2027-01').filter(([n]) => n === 'Eau minérale')).toEqual([['Eau minérale', WATER]])
      expect(r.entries).toEqual(x.entries)
      expect(r.transfers).toEqual(x.transfers)
      expect(!!closureOf(r, M)).toBe(shut)
      expect(bal(r, 'courant', J.today)).toBe(bal(x, 'courant', J.today))
      expect(findBudget(r, M, 'XOF')!.changes!.at(-1)).toMatchObject({ from: 0, to: WATER, reason: 'Eau minérale ajoutée au budget' })
      if (shut) expect(r.reports.find((y) => y.month === M)!.rows.find((y) => y.name === 'Eau minérale')).toMatchObject({ revised: WATER, actual: 0 })
      expect(() => checkDoc(r)).not.toThrow()
      expect(upkeep(r, J).doc).toBe(r)
    }
  })
})
