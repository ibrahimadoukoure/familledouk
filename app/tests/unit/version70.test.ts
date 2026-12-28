import { describe, expect, it } from 'vitest'
import { checkDoc } from '../../src/domain/check'
import { InvalidError, remove, save } from '../../src/domain/commands'
import { debtDues, debtMonth, isSettled, moveDebt, nextOf, owedOn, potOf, undoMove, worth } from '../../src/domain/debts'
import { balance, movements } from '../../src/domain/engine'
import { addLines, parseCsv, readDates, readLines, readTable, signedAmount } from '../../src/domain/statement'
import { reminders, toIcs } from '../../src/domain/ics'
import { merge } from '../../src/domain/merge'
import { netWorth } from '../../src/domain/networth'
import { quickView } from '../../src/domain/quick'
import type { Debt, Doc, Draft } from '../../src/domain/types'
import { deriveKey, newSalt, seal } from '../../src/services/crypto'
import { checkOrRescue, DamagedError, readBackup } from '../../src/services/vault'
import { at, D, entry, home, pay, recurring } from './helpers'

const debt = (o: Partial<Draft<Debt>>): Draft<Debt> => ({ id: 'd1', kind: 'dette', name: 'Oncle fictif', currency: 'XOF', amount: 100_000, payments: [], note: '', archived: false, ...o })
const add = (o: Partial<Draft<Debt>> = {}, d = home()) => save(d, 'debts', debt(o), D)
const one = (d: Doc) => d.debts.find((x) => x.id === 'd1')!
const move = (way: 'in' | 'out', amount: number, o = {}) => ({ id: 'm1', way, date: '2026-12-20', accountId: 'courant', amount, interest: 0, method: 'Virement', ...o })
const cash = (d: Doc) => balance(d, d.accounts.find((a) => a.id === 'courant')!, D.today)
const month = (d: Doc) => { const v = quickView(d, '2026-12', D.today); return [v.spent, v.income] }

describe('Dettes, prêts et tontines', () => {
  it('Rembourser réduit la dette et le compte, jamais compté comme dépense', () => {
    const a = add(), b = moveDebt(a, 'd1', move('out', 30_000), D)
    expect(owedOn(one(b))).toBe(70_000); expect(cash(b)).toBe(470_000); expect(month(b)).toEqual(month(a))
    expect(netWorth(b, D.today).net).toEqual(netWorth(a, D.today).net)
  })
  it('Seuls les intérêts deviennent une dépense ; le même geste envoyé deux fois ne compte qu’une fois ; annuler rétablit tout', () => {
    const a = add(), b = moveDebt(a, 'd1', move('out', 30_000, { interest: 2_000 }), D)
    expect(cash(b)).toBe(468_000); expect(b.entries.map((e) => e.amount)).toEqual([2_000])
    expect(moveDebt(b, 'd1', move('out', 30_000), D)).toBe(b)
    const c = undoMove(b, 'd1', 'm1', D)
    expect(cash(c)).toBe(500_000); expect(owedOn(one(c))).toBe(100_000); expect(c.entries.every((e) => e.deletedAt)).toBe(true)
  })
  it('Refuse un remboursement supérieur au reste, une autre devise, un compte d’épargne et une date future', () => {
    const a = add()
    for (const m of [move('out', 100_001), move('out', 10, { accountId: 'canada' }), move('out', 10, { accountId: 'epargne' }), move('out', 10, { date: '2026-12-26' }), move('out', 0)]) expect(() => moveDebt(a, 'd1', m, D)).toThrow(InvalidError)
  })
  it('Prêt accordé : une créance, l’encaisser n’est pas un revenu', () => {
    const a = add({ kind: 'pret' }), b = moveDebt(a, 'd1', move('in', 40_000), D)
    expect(worth(one(b))).toBe(60_000); expect(cash(b)).toBe(540_000); expect(month(b)).toEqual(month(a)); expect(debtDues(b, '2030-01-01')).toEqual([])
  })
  it('Échéances : retards, avance, dernière plus petite', () => {
    const a = add({ share: 30_000, every: 'mensuel', first: '2026-11-30' })
    expect(debtDues(a, '2027-12-31').map((x) => [x.date, x.amount])).toEqual([['2026-11-30', 30_000], ['2026-12-30', 30_000], ['2027-01-30', 30_000], ['2027-02-28', 10_000]])
    expect(nextOf(one(moveDebt(a, 'd1', move('out', 40_000), D)))).toMatchObject({ date: '2026-12-30', amount: 20_000 })
    expect(debtMonth(a, '2026-12', D.today, 'XOF')).toBe(-60_000)
    expect(debtMonth(moveDebt(a, 'd1', move('out', 30_000), D), '2026-12', D.today, 'XOF')).toBe(-60_000)
  })
  it('Tontine : cotiser constitue un avoir, recevoir le pot le retourne, la dernière cotisation solde', () => {
    let d = add({ kind: 'tontine', amount: 0, share: 10_000, every: 'hebdo', first: '2026-12-01', rounds: 3, turn: 2 })
    expect(potOf(one(d))).toEqual({ date: '2026-12-08', amount: 30_000 })
    d = moveDebt(d, 'd1', move('out', 10_000), D); expect(worth(one(d))).toBe(10_000)
    d = moveDebt(d, 'd1', move('in', 30_000, { id: 'm2' }), D); expect(worth(one(d))).toBe(-20_000); expect(potOf(one(d))).toBeNull()
    d = moveDebt(d, 'd1', move('out', 20_000, { id: 'm3' }), D); expect(worth(one(d))).toBe(0); expect(isSettled(one(d))).toBe(true); expect(cash(d)).toBe(500_000); expect(month(d)).toEqual(month(home()))
  })
  it('Un compte lié à une dette ne se supprime pas', () => expect(() => remove(moveDebt(add(), 'd1', move('out', 1_000), D), 'accounts', 'courant', D)).toThrow())
  it('Un budget 6.0 sans dettes s’ouvre ; deux remboursements saisis sur deux appareils sont gardés', () => {
    const { debts: _, ...old } = home()
    expect(checkDoc(JSON.parse(JSON.stringify(old))).debts).toEqual([])
    const base = add(), mine = moveDebt(base, 'd1', move('out', 10_000), at('2026-12-25')), theirs = save(base, 'entries', entry({ id: 'e9', payments: [pay(10_000)] }), D)
    const { doc } = merge(base, mine, theirs, D.now)
    expect(owedOn(one(doc))).toBe(90_000); expect(doc.entries.some((e) => e.id === 'e9')).toBe(true)
  })
  it('Même dette remboursée sur deux appareils : les deux versements comptent, sauf s’ils dépassent le reste', () => {
    const base = add(), both = (n: number) => merge(base, moveDebt(base, 'd1', move('out', n), D), moveDebt(base, 'd1', move('out', n + 1, { id: 'm2' }), D), D.now).doc
    expect(owedOn(one(both(20_000)))).toBe(59_999); expect(one(both(20_000)).dispute).toBeUndefined(); expect(one(both(60_000)).dispute).toBeDefined()
  })
  it('L’historique garde l’appareil quand il est connu', () => expect(save(home(), 'debts', debt({}), { ...D, by: 'Téléphone A' }).debts[0]!.history[0]!.by).toBe('Téléphone A'))
})

describe('Relevé de compte', () => {
  const courant = (d: Doc) => d.accounts.find((a) => a.id === 'courant')!
  const CSV = 'Compte;fictif\nDate;Libellé;Débit;Crédit\n10/12/2026;"MARCHE ; COCODY";10 000;\n11/12/2026;VIREMENT SALAIRE;;450.000\n11/12/2026;CARBURANT;5000;\n11/12/2026;CARBURANT;5000;\n26/12/2026;FUTUR;1000;\n01/09/2026;ANCIEN;1000;\nTotal;;;'
  it('Montants et dates : formats ivoiriens et canadiens', () => {
    expect([signedAmount('-12 500', 'XOF'), signedAmount('1.250.000', 'XOF'), signedAmount('(1,234.50)', 'CAD'), signedAmount('12,5 $', 'CAD'), signedAmount('12,50', 'XOF'), signedAmount('12.500', 'XOF'), signedAmount('abc', 'XOF')]).toEqual([-12_500, 1_250_000, -123_450, 1_250, null, 12_500, null])
    expect(readDates(['03/04/2026', '25/04/2026'])).toEqual(['2026-04-03', '2026-04-25']); expect(readDates(['03/04/2026', '04/25/2026'])).toEqual(['2026-03-04', '2026-04-25'])
    expect(readDates(['2026-04-03', '20260403', '31/02/2026', 'x'])).toEqual(['2026-04-03', '2026-04-03', null, null])
    expect(parseCsv('a,"b ""c"", d"\r\n1,2')).toEqual([['a', 'b "c", d'], ['1', '2']])
  })
  it('Écarte ce qui est déjà saisi, futur ou antérieur à l’ouverture ; garde deux achats identiques', () => {
    const d = save(home(), 'entries', entry({ payments: [pay(10_000)] }), D), r = readLines(d, courant(d), readTable(CSV, 'XOF'), D.today)
    expect(r.unread).toBe(1)
    expect(r.lines.map((l) => [l.label, l.amount, l.why])).toEqual([['MARCHE ; COCODY', -10_000, 'déjà saisie'], ['VIREMENT SALAIRE', 450_000, undefined], ['CARBURANT', -5_000, undefined], ['CARBURANT', -5_000, undefined], ['FUTUR', -1_000, 'date future'], ['ANCIEN', -1_000, 'avant l’ouverture du compte']])
  })
  it('Enregistre, et relire le même relevé n’ajoute rien', () => {
    const d = home(), t = readTable(CSV, 'XOF'), ok = readLines(d, courant(d), t, D.today).lines.filter((l) => !l.why), next = addLines(d, courant(d), ok, D)
    expect(cash(next)).toBe(500_000 - 10_000 + 450_000 - 10_000); expect(readLines(next, courant(next), t, D.today).lines.filter((l) => !l.why)).toEqual([]); expect(addLines(next, courant(next), ok, D)).toBe(next)
  })
  it('Une ligne classée en virement déplace l’argent sans dépense', () => {
    const d = home(), [l] = readLines(d, courant(d), readTable('2026-12-12,Epargne,-40000', 'XOF'), D.today).lines, n = addLines(d, courant(d), [{ ...l!, target: 'vers:epargne' }], D)
    expect(n.entries).toEqual([]); expect(movements(n, 'epargne').map((m) => m.amount)).toEqual([40_000])
  })
  it('Une ligne supprimée puis relue reste supprimée', () => {
    const d = home(), t = readTable('2026-12-12,Taxi,-4000', 'XOF'), l = readLines(d, courant(d), t, D.today).lines, n = remove(addLines(d, courant(d), l, D), 'entries', l[0]!.id, D)
    expect(readLines(n, courant(n), t, D.today).lines[0]!.why).toBe('déjà saisie')
  })
})

describe('Agenda', () => {
  it('Factures, charges régulières, dettes ; montants absents par défaut ; lignes de 75 octets', () => {
    let d = save(home(), 'entries', entry({ id: 'f1', title: 'Facture, été; très longue facture d’électricité à régler avant la fin du mois en cours', due: '2026-12-30' }), D)
    d = save(d, 'recurring', recurring({ id: 'r1' }), D); d = add({ share: 50_000, every: 'mensuel', first: '2027-01-05' }, d)
    const l = reminders(d, D.today); expect(l.map((x) => x.date)).toEqual(['2026-12-28', '2026-12-30', '2027-01-05', '2027-01-28', '2027-02-05', '2027-02-28'])
    const ics = toIcs(l, D.now); expect(ics).not.toMatch(/FCFA/); expect(toIcs(l, D.now, true)).toMatch(/FCFA/)
    const lines = ics.split('\r\n'); expect(lines.every((x) => new TextEncoder().encode(x).length <= 75)).toBe(true); expect(ics.replace(/\r\n /g, '')).toContain('Facture\\, été\\; très')
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(6); expect(new Set(ics.match(/UID:.*/g)).size).toBe(6)
  })
})

describe('Budget abîmé', () => {
  const PASS = 'phrase fictive', broken = () => ({ ...home(), accounts: 'illisible' })
  it('Propose la dernière copie saine et un export, sans rien effacer', async () => {
    const salt = newSalt(), key = await deriveKey(PASS, salt), good = home(), snap = async (x: unknown, savedAt: string) => ({ ...(await seal(x, key, salt)), savedAt })
    const copies = [await snap(broken(), '2026-12-25T10:00:00Z'), await snap({ data: good }, '2026-12-24T10:00:00Z')]
    let used: Doc | undefined
    const e = await checkOrRescue(broken(), PASS, async () => copies, async (doc) => { used = doc; return { session: {} as never, doc } }).catch((x) => x) as DamagedError
    expect(e).toBeInstanceOf(DamagedError); expect(e.rescue.copy!.savedAt).toBe('2026-12-24T10:00:00Z'); await e.rescue.resume(); expect(used!.accounts).toHaveLength(4)
    await expect(readBackup(await e.rescue.raw(), 'autre phrase')).rejects.toThrow('incorrecte')
  })
  it('Sans copie saine, l’export reste possible', async () => {
    const e = await checkOrRescue(broken(), PASS, async () => [], async () => { throw new Error() }).catch((x) => x) as DamagedError
    expect(e.rescue.copy).toBeNull(); expect(JSON.parse(await e.rescue.raw())).toHaveProperty('cipher')
  })
})
