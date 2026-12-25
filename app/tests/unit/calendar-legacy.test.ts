import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { save } from '../../src/domain/commands'
import { journalCsv } from '../../src/domain/csv'
import { addMonths, isDate, lastDay, shiftDate } from '../../src/domain/dates'
import { goalView, monthView, yearRows } from '../../src/domain/engine'
import { findBudget } from '../../src/domain/budget'
import { journal } from '../../src/domain/journal'
import { convertLegacy, legacyPeople, type OldData } from '../../src/domain/legacy'
import { nextDue, occurrences } from '../../src/domain/recurring'
import { makeBackup, readBackup } from '../../src/services/vault'
import type { Recurring } from '../../src/domain/types'
import { at, D, entry, home, pay, recurring } from './helpers'

const rec = (o: Parameters<typeof recurring>[0]) => ({ ...recurring(o), id: 'r' }) as Recurring
describe('Calendrier', () => {
  it('mois et bissextiles', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01'); expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(lastDay('2028-02')).toBe('2028-02-29'); expect(isDate('2027-02-29')).toBe(false)
    expect(shiftDate('2026-12-31', 2)).toBe('2027-02-28')
  })
  it('récurrences : le 31 reste ancré, toutes les fréquences, fin respectée', () => {
    expect(occurrences(rec({ start: '2026-12-31' }), '2026-12-01', '2027-04-30')).toEqual(['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
    expect(occurrences(rec({ start: '2026-12-01', frequency: 'hebdo' }), '2026-12-01', '2026-12-31')).toHaveLength(5)
    expect(occurrences(rec({ start: '2026-01-15', frequency: 'trimestriel' }), '2026-01-01', '2026-12-31')).toHaveLength(4)
    expect(occurrences(rec({ start: '2024-02-29', frequency: 'annuel' }), '2024-01-01', '2026-12-31')).toEqual(['2024-02-29', '2025-02-28', '2026-02-28'])
    expect(occurrences(rec({ start: '2026-12-01', frequency: 'perso', every: 10, unit: 'jours', end: '2026-12-15' }), '2026-12-01', '2027-12-31')).toEqual(['2026-12-01', '2026-12-11'])
  })
  it('échéance ignorée, rythme verrouillé après enregistrement', () => {
    let d = save(home(), 'recurring', recurring({ id: 'r', start: '2026-11-10', skipped: ['2026-11-10'] }), D)
    expect(nextDue(d, d.recurring[0]!, D.today)).toBe('2026-12-10')
    d = save(d, 'entries', entry({ recurringId: 'r', occurrence: '2026-12-10' }), D)
    expect(nextDue(d, d.recurring[0]!, D.today)).toBe('2027-01-10')
    expect(() => save(d, 'recurring', { ...d.recurring[0]!, start: '2026-11-11' }, D)).toThrow('rythme')
  })
  it('projet : reste et versement mensuel nécessaire', () => {
    const d = save(home(), 'goals', { name: 'Installation Canada', kind: 'projet', accountId: 'epargne', target: 1_000_000, end: '2027-06', priority: 'haute', note: '', archived: false }, D)
    expect(goalView(d, d.goals[0]!, D.today)).toMatchObject({ saved: 100_000, left: 900_000, percent: 10, monthly: 150_000 })
  })
  it('bilan annuel : le total égale la somme des mois', () => {
    let d = save(home(), 'entries', entry({ payments: [pay(10_000)] }), D)
    d = save(d, 'entries', entry({ amount: 7_000, payments: [pay(7_000, { date: '2026-11-02' })], date: '2026-11-02' }), D)
    const rows = yearRows(d, '2026', D.today)
    expect(rows.at(-1)!.spent.total).toBe(17_000); expect(rows.slice(0, 12).reduce((a, r) => a + r.spent.total, 0)).toBe(17_000)
  })
  it('CSV : formules neutralisées, décimales françaises', () => {
    const d = save(home(), 'entries', entry({ title: '=HYPERLINK("x")', currency: 'CAD', amount: 8_525, note: 'a;b' }), D)
    const csv = journalCsv(journal(d))
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`); expect(csv).toContain(';85,25;'); expect(csv).toContain('"a;b"')
  })
})
describe('Volume', () => {
  it('20 000 opérations : sauvegarde relue et calculs en moins de deux secondes', async () => {
    const d = home(), seed = save(d, 'entries', entry({ payments: [pay(1_000)], amount: 1_000 }), D).entries[0]!
    const big = { ...d, entries: Array.from({ length: 20_000 }, (_, i) => ({ ...seed, id: 'e' + i, payments: [{ ...seed.payments[0]!, id: 'p' + i }] })) }
    const back = await readBackup(await makeBackup(big, 'phrase fictive longue'), 'phrase fictive longue')
    const t = performance.now()
    expect(back.kind === 'v2' && monthView(back.doc, '2026-12', D.today).spent.total).toBe(20_000_000)
    expect(yearRows(big, '2026', D.today).at(-1)!.spent.total).toBe(20_000_000)
    expect(performance.now() - t).toBeLessThan(2_000)
  })
})
describe('Reprise d’une vraie sauvegarde de la version 1 (données fictives)', async () => {
  const b = await readBackup(readFileSync(new URL('../fixtures/sauvegarde-v1-fictive.json', import.meta.url), 'utf8'), 'sauvegarde-fictive')
  const data = (b.kind === 'v1' ? b.data : null) as OldData
  const r = convertLegacy(data, { Awa: 'mem-2', Koffi: 'mem-1', 'Compte commun': 'mem-commun' }, D)
  it('reconnaît les personnes et conserve toutes les opérations', () => {
    expect(legacyPeople(data).sort()).toEqual(['Awa', 'Compte commun', 'Koffi'])
    expect(r.operations).toBe(data.ops.length + data.cad!.ops.length)
    expect(r.doc.members.map((m) => m.name)).toEqual(['Koffi', 'Awa', 'Commun (foyer)'])
  })
  it('retrouve les totaux affichés par l’ancienne application', () => {
    const v = monthView(r.doc, '2026-12', D.today)
    expect(v.received.total).toBe(600_000)
    expect(v.spent).toMatchObject({ total: 52_500, missing: [{ amount: 8_525, currency: 'CAD' }] })
    expect(v.treasury.total).toBe(422_500) // « Disponible du mois » de l'ancienne version
    const saved = Object.fromEntries(r.doc.goals.map((g) => [g.name, goalView(r.doc, g, D.today).saved]))
    expect(saved).toEqual({ 'Installation Canada': 150_000, 'Obligation test': 75_000 })
  })
  it('fige un budget par mois et par devise', () => {
    const total = (m: string, c: 'XOF' | 'CAD') => findBudget(r.doc, m, c)?.lines.reduce((a, l) => a + l.revised, 0)
    expect(total('2026-11', 'XOF')).toBe(295_000); expect(total('2026-12', 'XOF')).toBe(335_000); expect(total('2026-12', 'CAD')).toBe(145_055)
  })
  it('refuse un fichier incohérent', () => {
    expect(() => convertLegacy({ ...data, goals: [] }, {}, at('2026-12-25'))).toThrow('absent')
  })
})
