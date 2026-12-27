import { describe, expect, it } from 'vitest'
import { save, setSettings } from '../../src/domain/commands'
import { checkDoc } from '../../src/domain/check'
import { proposeBudget, reviseBudget } from '../../src/domain/budget'
import { demoDoc } from '../../src/domain/demo'
import { quickPay, quickView } from '../../src/domain/quick'
import { addHealth, awaitsHealth, carryForward, fromDemo, HEALTH, HEALTH_START } from '../../src/domain/start'
import type { Doc } from '../../src/domain/types'
import { at, D, home, recurring } from './helpers'

type Lines = [string, number][]
const budget = (d: Doc, month: string, lines: Lines, clock = D, currency: 'XOF' | 'CAD' = 'XOF') => save(d, 'budgets', reviseBudget(d.budgets.find((b) => b.month === month && b.currency === currency), month, currency, 600_000, lines.map(([categoryId, amount]) => ({ categoryId, amount }))), clock)
const health = (d: Doc, month: string) => d.budgets.find((b) => b.month === month)?.lines.find((l) => l.categoryId === HEALTH)?.revised

describe('Santé à 65 000 FCFA', () => {
  const old: Lines = [['cat-alimentation', 145_000]]
  it('s’ajoute au budget existant, compte dans le total prévu et passe le contrôle', () => {
    const r = addHealth(budget(home(), '2026-12', old), D); expect([r.added, health(r.doc, '2026-12')]).toEqual([1, HEALTH_START])
    const v = quickView(r.doc, '2026-12', D.today); expect([v.planned, v.lines.find((l) => l.id === HEALTH)!.left]).toEqual([210_000, 65_000]); checkDoc(structuredClone(r.doc))
  })
  it('ne remplace jamais un montant saisi, ni une sous-catégorie, ni un poste mis à zéro', () => {
    for (const l of [[HEALTH, 40_000], ['cat-pharmacie', 20_000], [HEALTH, 0]] as Lines) { const d = budget(home(), '2026-12', [...old, l]), r = addHealth(d, D); expect(r.added).toBe(0); expect(r.doc.budgets).toEqual(d.budgets) }
  })
  it('ne revient pas après avoir été changée ou retirée', () => {
    const d = addHealth(budget(home(), '2026-12', old), D).doc
    expect(awaitsHealth(d)).toBe(false); const less = addHealth(budget(d, '2026-12', [...old, [HEALTH, 40_000]]), D).doc; expect(health(less, '2026-12')).toBe(40_000)
    const none = budget(d, '2026-12', old), next = proposeBudget(addHealth(none, D).doc, '2027-01', 'XOF', false); expect(next.lines.filter((l) => l.amount).map((l) => l.categoryId)).toEqual(['cat-alimentation'])
  })
  it('fige les mois passés et donne au mois en cours son propre budget', () => {
    const d = budget(home(), '2026-11', old, at('2026-11-03')), r = addHealth(d, D).doc; expect([health(r, '2026-11'), health(r, '2026-12')]).toEqual([undefined, HEALTH_START]); expect(r.budgets[0]).toEqual(d.budgets[0])
  })
  it('laisse tranquilles un foyer sans budget et un budget canadien', () => { for (const d of [home(), budget(home(), '2026-12', [['cat-divers', 5_000]], D, 'CAD')]) expect(addHealth(d, D).doc).toBe(d) })
})

describe('Modifications gardées d’un mois à l’autre', () => {
  const charge = save(home(), 'recurring', recurring({ id: 'r', start: '2026-10-05' }), at('2026-10-01'))
  it('une enveloppe baissée ou retirée n’est pas remise au montant de la charge récurrente', () => {
    const low = budget(charge, '2026-12', [['cat-menage', 40_000], ['cat-loisirs', 10_000]]); expect(proposeBudget(low, '2027-01', 'XOF', false).lines).toContainEqual({ categoryId: 'cat-menage', amount: 40_000 })
    expect(proposeBudget(budget(charge, '2026-12', [['cat-loisirs', 10_000]]), '2027-01', 'XOF', false).lines.map((l) => l.categoryId)).toEqual(['cat-loisirs'])
  })
  it('une charge augmentée depuis relève bien l’enveloppe', () => {
    const d = budget(charge, '2026-12', [['cat-menage', 60_000]]), r = d.recurring[0]!; expect(proposeBudget(save(d, 'recurring', { ...r, amount: 70_000 }, at('2026-12-26')), '2027-01', 'XOF', false).lines).toEqual([{ categoryId: 'cat-menage', amount: 70_000 }])
    expect(proposeBudget(save(budget(charge, '2026-12', [['cat-menage', 40_000]]), 'recurring', { ...r, note: 'x' }, at('2026-12-26')), '2027-01', 'XOF', false).lines[0]!.amount).toBe(40_000)
  })
  it('un changement se reporte sur les mois déjà préparés, sans toucher aux autres postes ni au passé', () => {
    let d = budget(budget(budget(home(), '2026-11', [[HEALTH, 30_000]], at('2026-11-03')), '2026-12', [[HEALTH, 65_000], ['cat-loisirs', 40_000]]), '2027-01', [[HEALTH, 65_000], ['cat-loisirs', 90_000]])
    const was = { income: 600_000, lines: [{ categoryId: HEALTH, amount: 65_000 }, { categoryId: 'cat-loisirs', amount: 40_000 }] }
    d = budget(d, '2026-12', [[HEALTH, 80_000], ['cat-loisirs', 40_000]]); d = carryForward(d, d.budgets.find((b) => b.month === '2026-12')!, was, D)
    expect(['2026-11', '2026-12', '2027-01'].map((m) => health(d, m))).toEqual([30_000, 80_000, 80_000]); expect(d.budgets.find((b) => b.month === '2027-01')!.lines.find((l) => l.categoryId === 'cat-loisirs')!.revised).toBe(90_000)
  })
})

describe('Budget commencé depuis la découverte', () => {
  it('reprend ce que l’utilisateur a changé et aucun montant fictif', () => {
    const example = demoDoc(D.today); let d = save(example, 'members', { ...example.members[0]!, name: 'Koffi' }, D)
    const b = d.budgets[0]!; d = save(d, 'budgets', reviseBudget(b, b.month, 'XOF', b.income.revised, b.lines.map((l) => ({ categoryId: l.categoryId, amount: l.categoryId === HEALTH ? 80_000 : l.revised }))), D)
    const v = quickView(d, '2026-12', D.today); d = quickPay(d, v.lines[0]!, { month: '2026-12', amount: 1_000, accountId: v.accounts[0]!.id, date: D.today }, D)
    const r = fromDemo(setSettings(d, { lockMinutes: 20 }), example, D); checkDoc(structuredClone(r))
    expect(r.members[0]!.name).toBe('Koffi'); expect(r.settings.lockMinutes).toBe(20); expect([r.entries, r.accounts, r.recurring, r.transfers, r.goals, r.rates].map((l) => l.length)).toEqual([0, 0, 0, 0, 0, 0])
    expect(r.budgets.map((x) => [x.income.revised, x.lines.map((l) => [l.categoryId, l.revised])])).toEqual([[0, [[HEALTH, 80_000]]]])
  })
})
