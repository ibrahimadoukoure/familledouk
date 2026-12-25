import { describe, expect, it } from 'vitest'
import { budgetView, findBudget, proposeBudget, reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { InvalidError, paymentsFor, remove, restore, save, usage } from '../../src/domain/commands'
import { balance, breakdown, dueOf, monthView, statusOf } from '../../src/domain/engine'
import { journal } from '../../src/domain/journal'
import { entryFrom, pending } from '../../src/domain/recurring'
import { makeBackup, readBackup } from '../../src/services/vault'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home, pay, recurring, transfer } from './helpers'

const bal = (d: Doc, id: string, day = D.today) => balance(d, d.accounts.find((a) => a.id === id)!, day)
const wealth = (d: Doc) => ['courant', 'epargne', 'caisse'].reduce((s, a) => s + bal(d, a), 0)

describe('Tests d’acceptation', () => {
  it('A. électricité prévue 30 000 puis payée 32 500 : un seul débit', () => {
    let d = save(home(), 'recurring', recurring({ id: 'elec', title: 'CIE', amount: 30_000, categoryId: 'cat-electricite', start: '2026-12-15' }), D)
    expect(bal(d, 'courant')).toBe(500_000)
    const [p] = pending(d, '2026-12-01', '2026-12-31')
    const bill = { ...entryFrom(p!), id: 'f1', amount: 32_500, payments: [pay(32_500)] }
    d = save(d, 'entries', bill, D)
    expect(bal(d, 'courant')).toBe(467_500)
    expect(pending(d, '2026-12-01', '2026-12-31')).toHaveLength(0)
    expect(d.entries[0]!.expected).toBe(30_000)
    expect(() => save(d, 'entries', { ...bill, id: 'f2' }, D)).toThrow('déjà enregistrée')
    expect(bal(d, 'courant')).toBe(467_500)
  })
  it('B. deux factures SODECI différentes conservées', () => {
    let d = save(home(), 'entries', entry({ title: 'SODECI', amount: 14_250, categoryId: 'cat-eau', date: '2026-11-08', payments: [pay(14_250, { date: '2026-11-08' })] }), D)
    d = save(d, 'entries', entry({ title: 'SODECI', amount: 18_900, categoryId: 'cat-eau', payments: [pay(18_900)] }), D)
    expect(journal(d, { categoryId: 'cat-eau' }).map((r) => r.amount)).toEqual([18_900, 14_250])
    expect(monthView(d, '2026-11', D.today).spent.total).toBe(14_250)
    expect(monthView(d, '2026-12', D.today).spent.total).toBe(18_900)
  })
  it('C. aide-ménagère proposée chaque mois sans paiement automatique', () => {
    const d = save(home(), 'recurring', recurring({}), D)
    expect(monthView(d, '2026-12', D.today).upcoming.total).toBe(60_000)
    expect(monthView(d, '2027-02', '2027-02-10').upcoming.total).toBe(180_000) // 28/12, 28/01, 28/02
    expect(bal(d, 'courant', '2027-02-10')).toBe(500_000)
    expect(d.entries).toHaveLength(0)
  })
  it('D. dépense de santé visible dans journal, budget, compte et bilan', () => {
    let d = save(home(), 'budgets', reviseBudget(undefined, '2026-12', 'XOF', 0, [{ categoryId: 'cat-sante', amount: 40_000 }]), D)
    d = save(d, 'entries', entry({ title: 'Pharmacie', amount: 12_000, categoryId: 'cat-pharmacie', payments: [pay(12_000)] }), D)
    expect(journal(d, { categoryId: 'cat-sante' })).toHaveLength(1)
    expect(budgetView(d, findBudget(d, '2026-12', 'XOF')!).rows[0]).toMatchObject({ actual: 12_000, left: 28_000 })
    expect(bal(d, 'courant')).toBe(488_000)
    expect(breakdown(d, '2026-12', 'depense', 'categoryId', D.today)[0]).toMatchObject({ key: 'cat-pharmacie', value: { total: 12_000 } })
  })
  it('E. catégorie personnalisée conservée après sauvegarde et relecture', async () => {
    const d = save(home(), 'categories', { name: 'Tontine', kind: 'depense', nature: 'fixe', obligatory: false, archived: false }, D)
    const back = await readBackup(await makeBackup(d, 'phrase fictive longue'), 'phrase fictive longue')
    expect(back.kind === 'v2' && back.doc.categories.some((c) => c.name === 'Tontine')).toBe(true)
  })
  it('F. transfert courant → épargne sans création de richesse', () => {
    const d0 = home(), d = save(d0, 'transfers', transfer({}), D)
    expect(wealth(d)).toBe(wealth(d0))
    const v = monthView(d, '2026-12', D.today)
    expect([v.received.total, v.spent.total, v.saved.total]).toEqual([0, 0, 40_000])
    const fee = save(d0, 'transfers', transfer({ fees: 500 }), D)
    expect(wealth(fee)).toBe(wealth(d0) - 500)
    expect(monthView(fee, '2026-12', D.today).spent.total).toBe(500)
  })
  it('G. correction d’une dépense payée : débit remplacé, historique gardé', () => {
    const input = { date: '2026-12-10', accountId: 'courant', amount: 0, accountAmount: 0, method: 'Virement' }
    let d = save(home(), 'entries', entry({ id: 'x', payments: paymentsFor([], 'payee', 10_000, input, true) }), D)
    const old = d.entries[0]!
    d = save(d, 'entries', { ...old, amount: 12_000, payments: paymentsFor(old.payments, 'payee', 12_000, input, true) }, D)
    expect(d.entries).toHaveLength(1)
    expect(d.entries[0]!.payments).toHaveLength(1)
    expect(d.entries[0]!.payments[0]!.id).toBe(old.payments[0]!.id)
    expect(bal(d, 'courant')).toBe(488_000)
    expect(d.entries[0]!.history.at(-1)).toMatchObject({ action: 'modification', before: { amount: 10_000 } })
  })
  it('H. nouveau budget mensuel sans effet rétroactif', () => {
    let d = save(home(), 'budgets', reviseBudget(undefined, '2026-12', 'XOF', 900_000, [{ categoryId: 'cat-loisirs', amount: 50_000 }]), D)
    const dec = JSON.stringify(findBudget(d, '2026-12', 'XOF'))
    const jan = at('2027-01-03')
    d = save(d, 'budgets', reviseBudget(undefined, '2027-01', 'XOF', 950_000, [{ categoryId: 'cat-loisirs', amount: 80_000 }]), jan)
    d = save(d, 'budgets', reviseBudget(findBudget(d, '2027-01', 'XOF'), '2027-01', 'XOF', 950_000, [{ categoryId: 'cat-loisirs', amount: 70_000 }]), jan)
    expect(JSON.stringify(findBudget(d, '2026-12', 'XOF'))).toBe(dec)
    expect(findBudget(d, '2027-01', 'XOF')!.lines[0]).toEqual({ categoryId: 'cat-loisirs', initial: 80_000, revised: 70_000 })
    expect(() => save(d, 'budgets', reviseBudget(findBudget(d, '2026-12', 'XOF'), '2026-12', 'XOF', 1, []), jan)).toThrow('figé')
  })
  it('I. sauvegarde restaurée à l’identique, altération et mauvais mot de passe refusés', async () => {
    let d = save(home(), 'entries', entry({ payments: [pay(4_000)] }), D)
    d = save(d, 'transfers', transfer({}), D)
    const file = await makeBackup(d, 'phrase fictive longue')
    expect(file).not.toContain('courant')
    const back = await readBackup(file, 'phrase fictive longue')
    expect(back.kind === 'v2' && back.doc).toEqual(d)
    await expect(readBackup(file, 'autre phrase longue')).rejects.toThrow('incorrecte')
    const bad = JSON.parse(file); bad.cipher = (bad.cipher[0] === 'A' ? 'B' : 'A') + bad.cipher.slice(1)
    await expect(readBackup(JSON.stringify(bad), 'phrase fictive longue')).rejects.toThrow()
  })
})

describe('Paiements partiels, suppression et cohérence', () => {
  it('paiements partiels : reste dû, statut, retard, dépassement refusé', () => {
    let d = save(home(), 'entries', entry({ id: 'b', amount: 90_000, date: '2026-11-20', due: '2026-12-05', payments: [pay(30_000)] }), D)
    const b = d.entries[0]!
    expect(statusOf(b)).toBe('partielle'); expect(dueOf(b)).toBe('2026-12-05')
    expect(monthView(d, '2026-12', D.today).unpaid.total).toBe(60_000)
    expect(() => save(d, 'entries', { ...b, payments: [...b.payments, pay(60_001)] }, D)).toThrow('dépasse')
    d = save(d, 'entries', { ...b, payments: [...b.payments, pay(60_000, { accountId: 'caisse', date: '2026-12-20' })] }, D)
    expect(statusOf(d.entries[0]!)).toBe('payée')
    expect([bal(d, 'courant'), bal(d, 'caisse')]).toEqual([470_000, -10_000])
  })
  it('revenu attendu jamais compté comme encaissé', () => {
    const d = save(home(), 'entries', entry({ kind: 'revenu', categoryId: 'rev-1', amount: 600_000, date: '2026-12-30', obligatory: false }), D)
    const v = monthView(d, '2026-12', D.today)
    expect([v.received.total, v.expected.total, bal(d, 'courant')]).toEqual([0, 600_000, 500_000])
    expect(v.savingRate).toBeNull()
  })
  it('reste à vivre, capacité et projection suivent leur définition', () => {
    let d = save(home(), 'entries', entry({ kind: 'revenu', categoryId: 'rev-1', amount: 600_000, payments: [pay(600_000)] }), D)
    d = save(d, 'entries', entry({ amount: 200_000, obligatory: true, payments: [pay(200_000)] }), D)
    d = save(d, 'entries', entry({ amount: 50_000 }), D)
    d = save(d, 'recurring', recurring({}), D)
    d = save(d, 'transfers', transfer({ sent: 60_000, received: 60_000 }), D)
    const v = monthView(d, '2026-12', D.today)
    expect(v.livingActual.total).toBe(400_000)
    expect(v.livingForecast.total).toBe(340_000)
    expect(v.savingCapacity.total).toBe(290_000)
    expect(v.savingRate).toBe(10)
    d = { ...d, accounts: d.accounts.filter((a) => a.id !== 'canada') }
    expect(monthView(d, '2026-12', D.today).projection!.total).toBe(890_000 - 50_000 - 60_000)
  })
  it('suppression réversible ; une fiche utilisée ne se supprime pas', () => {
    let d = save(home(), 'entries', entry({ id: 's', payments: [pay(10_000)] }), D)
    expect(usage(d, 'accounts', 'courant')).toContain('Archivez')
    expect(() => remove(d, 'categories', 'cat-divers', D)).toThrow(InvalidError)
    d = remove(d, 'entries', 's', D)
    expect(bal(d, 'courant')).toBe(500_000)
    d = restore(d, 'entries', 's', D)
    expect(bal(d, 'courant')).toBe(490_000)
    expect(d.entries[0]!.history.map((h) => h.action)).toEqual(['création', 'suppression', 'restauration'])
  })
  it('saisies invalides refusées sans modifier les données', () => {
    const d = home()
    const bad = (o: Parameters<typeof entry>[0], msg: string) => expect(() => save(d, 'entries', entry(o), D)).toThrow(msg)
    bad({ amount: 0 }, 'supérieur'); bad({ amount: 1.5 }, 'supérieur'); bad({ date: '2026-02-30' }, 'date valide')
    bad({ categoryId: 'inconnue' }, 'catégorie'); bad({ payments: [pay(5, { date: '2026-12-26' })] }, 'futur')
    bad({ payments: [pay(5, { date: '2026-09-30' })] }, 'antérieure'); bad({ payments: [pay(5, { accountId: 'zz' })] }, 'compte')
    expect(d.entries).toHaveLength(0)
  })
  it('rapprochement : ajustement tracé, ni revenu ni dépense', () => {
    const d = save(home(), 'adjustments', { accountId: 'caisse', date: '2026-12-25', amount: -1_500, reason: 'Écart de caisse' }, D)
    const v = monthView(d, '2026-12', D.today)
    expect([bal(d, 'caisse'), v.spent.total, v.received.total]).toEqual([48_500, 0, 0])
  })
  it('proposition de budget : dernière enveloppe, récurrences et report', () => {
    let d = save(home(), 'budgets', reviseBudget(undefined, '2026-12', 'XOF', 0, [{ categoryId: 'cat-loisirs', amount: 50_000 }, { categoryId: 'cat-menage', amount: 55_000 }]), D)
    d = save(d, 'recurring', recurring({}), D)
    d = save(d, 'entries', entry({ categoryId: 'cat-loisirs', amount: 20_000, payments: [pay(20_000)] }), D)
    const get = (carry: boolean) => Object.fromEntries(proposeBudget(d, '2027-01', 'XOF', carry).lines.map((l) => [l.categoryId, l.amount]))
    expect(get(false)).toEqual({ 'cat-loisirs': 50_000, 'cat-menage': 60_000 })
    expect(get(true)).toEqual({ 'cat-loisirs': 80_000, 'cat-menage': 110_000 })
    expect(d.budgets).toHaveLength(1)
  })
  it('contrôle d’intégrité : référence cassée ou doublon refusés', () => {
    const d = save(home(), 'entries', entry({ payments: [pay(10_000)] }), D)
    expect(() => checkDoc({ ...d, accounts: d.accounts.slice(1) })).toThrow('incohérentes')
    expect(() => checkDoc({ ...d, entries: [...d.entries, ...d.entries] })).toThrow('double')
    expect(() => checkDoc({ ...d, schema: 9 })).toThrow('version')
  })
})
