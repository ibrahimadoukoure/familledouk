/** Constats de l'audit de la 4.1 : chaque cas reprend les montants fictifs du registre (F, C et Q). */
import { describe, expect, it } from 'vitest'
import { reply } from '../../src/domain/assistant'
import { reviseBudget } from '../../src/domain/budget'
import { checkDoc } from '../../src/domain/check'
import { coach } from '../../src/domain/coach'
import { remove, save } from '../../src/domain/commands'
import { dossier } from '../../src/domain/dossier'
import { balance, monthView } from '../../src/domain/engine'
import { monthEnd } from '../../src/domain/forecast'
import { disputes, settle } from '../../src/domain/disputes'
import { keepNewer, merge } from '../../src/domain/merge'
import { quickView } from '../../src/domain/quick'
import { changeAmount, entryFrom, pending } from '../../src/domain/recurring'
import type { Doc } from '../../src/domain/types'
import { at, D, entry, home, pay, recurring, transfer } from './helpers'

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')
const ask = (d: Doc, q: string, today = D.today, month = today.slice(0, 7)) => { const r = reply(d, q, month, today); return plain([r.head, ...r.items].join(' | ')) }
const bank = (d: Doc, today = D.today) => balance(d, d.accounts[0]!, today)
const plan = (d: Doc, income: number, lines: [string, number][], c = D, month = '2026-12') => save(d, 'budgets', reviseBudget(undefined, month, 'XOF', income, lines.map(([categoryId, amount]) => ({ categoryId, amount }))), c)
const bill = (amount: number, categoryId: string, o = {}) => entry({ title: 'Facture', amount, categoryId, date: '2026-12-05', due: '2026-12-15', ...o })
const NOW = '2026-12-25T13:00:00.000Z'

describe('F01 : une facture hors enveloppe est réservée', () => {
  const budget = plan(home(), 500_000, [['cat-logement', 100_000]])
  it('C52 : la marge devient −180 000 et la réponse n’est plus « Possible »', () => {
    const d = save(budget, 'entries', bill(480_000, 'cat-divers'), D), a = ask(d, 'Si je dépense 100 000 en loisirs ?')
    expect(quickView(d, '2026-12', D.today).forecast).toBe(-80_000)
    expect(a).toContain('manque de 180 000 FCFA'); expect(a).not.toContain('Possible'); expect(a).toContain('480 000 FCFA')
  })
  it('une facture couverte par son enveloppe n’est pas comptée deux fois, une facture plus lourde l’est en entier', () => {
    const left = (n: number) => quickView(save(budget, 'entries', bill(n, 'cat-logement'), D), '2026-12', D.today).forecast
    expect([left(80_000), left(120_000)]).toEqual([400_000, 380_000])
  })
  it('une fois payée, la facture passe du réservé au dépensé sans changer la marge', () => {
    const d = save(budget, 'entries', bill(480_000, 'cat-divers', { payments: [pay(480_000)] }), D)
    expect(quickView(d, '2026-12', D.today).forecast).toBe(-80_000)
  })
})

describe('F02 et F06 : paiements concurrents', () => {
  const base = save(home(), 'entries', { ...entry({ title: 'École', amount: 100_000 }), id: 'f' }, D)
  const put = (o: object, c = D, from = base) => save(from, 'entries', { ...entry({ title: 'École', amount: 100_000 }), ...o, id: 'f' }, c)
  const early = { ...D, now: '2026-12-25T09:00:00.000Z' }, late = { ...D, now: '2026-12-25T12:30:00.000Z' }
  it.each([['A en avance', late, early], ['B en avance', early, late], ['même heure', D, D]])('C48 et C49 : deux versements distincts restent tous les deux (%s)', (_n, ca, cb) => {
    const a = put({ payments: [pay(30_000)] }, ca), b = put({ payments: [pay(40_000)] }, cb)
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const r = merge(base, x, y, NOW)
      expect([bank(r.doc), r.doc.entries[0]!.payments.length]).toEqual([430_000, 2])
      expect(merge(base, x, r.doc, NOW).doc).toEqual(r.doc)
    }
  })
  it('dépassement du dû, montant différent ou suppression : les deux versions attendent une décision', () => {
    const cases: [Doc, Doc][] = [
      [put({ payments: [pay(70_000)] }, late), put({ payments: [pay(40_000)] }, early)],
      [put({ amount: 90_000 }, late), put({ amount: 80_000 }, early)],
      [put({ payments: [pay(40_000)] }, early), remove(base, 'entries', 'f', late)],
      [put({ payments: [pay(40_000)] }, late), remove(base, 'entries', 'f', early)],
    ]
    for (const [a, b] of cases) for (const [x, y] of [[a, b], [b, a]] as const) {
      const r = merge(base, x, y, NOW), e = r.doc.entries[0]! as { dispute?: unknown; deletedAt?: string }
      expect(e.dispute).toBeTruthy(); expect(e.deletedAt).toBeUndefined(); expect(r.notes.length).toBe(1)
      expect(merge(base, x, r.doc, NOW).doc).toEqual(r.doc); checkDoc(r.doc)
    }
  })
})

describe('F02 et F06 : le foyer tranche', () => {
  const base = save(home(), 'entries', { ...entry({ title: 'École', amount: 100_000 }), id: 'f' }, D), put = (n: number) => save(base, 'entries', { ...entry({ title: 'École', amount: 100_000 }), payments: [pay(n)], id: 'f' }, D)
  const over = merge(base, put(70_000), put(40_000), NOW).doc
  it('les deux versions sont décrites et le choix règle le solde', () => {
    const x = disputes(over)[0]!
    expect(plain(x.mine.join(' '))).toMatch(/Payé (40|70) 000 FCFA/); expect(plain(x.both!)).toBe('Garder les 2 paiements (montant porté à 110 000 FCFA)')
    const kept = (c: 'mine' | 'other' | 'both') => { const r = settle(over, 'entries', 'f', c, at('2026-12-26')); checkDoc(r); expect(disputes(r)).toEqual([]); return bank(r) }
    expect([kept('mine') + kept('other'), kept('both')]).toEqual([890_000, 390_000])
  })
  it('la décision passe chez l’autre appareil, sans nouveau désaccord', () => {
    const done = settle(over, 'entries', 'f', 'both', at('2026-12-26'))
    expect(merge(over, over, done, NOW).doc).toEqual(done); expect(keepNewer(over, done, NOW).doc).toBe(done)
  })
  it('version supprimée retenue : la fiche va à la corbeille', () => {
    const r = merge(base, put(40_000), remove(base, 'entries', 'f', D), NOW).doc
    expect(disputes(r)[0]!.other).toEqual(['Fiche supprimée']); expect(bank(settle(r, 'entries', 'f', 'other', at('2026-12-26')))).toBe(500_000)
  })
  it('tant que rien n’est tranché, la simulation est suspendue et le coach le dit en premier', () => {
    expect(ask(over, 'Si je dépense 100 000 en loisirs ?')).toContain('Simulation suspendue'); expect(coach(over, D.today).advice[0]!.id).toBe('desaccord')
  })
  it('même échéance réglée en deux fois sur deux appareils : les deux versements restent', () => {
    const b = save(home(), 'recurring', { ...recurring({ start: '2026-12-05' }), id: 'r' }, D), occ = (n: number) => save(b, 'entries', entry({ title: 'Ménage', amount: 60_000, categoryId: 'cat-menage', recurringId: 'r', occurrence: '2026-12-05', payments: [pay(n)] }), D)
    const r = merge(b, occ(20_000), occ(30_000), NOW).doc
    expect([bank(r), pending(r, '2026-12-01', '2026-12-31').length]).toEqual([450_000, 0]); expect(disputes(merge(b, occ(50_000), occ(30_000), NOW).doc).length).toBe(1)
  })
})

describe('F05 et C51 : une version ancienne réécrit une fiche', () => {
  const now = save(home(), 'entries', { ...entry({ payments: [pay(10_000)] }), id: 'f' }, D), known = save(now, 'entries', { ...now.entries[0]!, refunds: [pay(8_000, { date: '2026-12-12' })] }, D)
  const old = (d: Doc, o = {}) => { const { refunds: _r, ...e } = d.entries[0]!; return { ...d, entries: [{ ...e, ...o, history: [...e.history, { at: NOW, action: 'modification' as const, before: {} }], updatedAt: NOW }] } }
  it('le remboursement disparu est rétabli et signalé, la modification est gardée', () => {
    const r = keepNewer(known, old(known, { note: 'vu' }), NOW)
    expect([bank(known), bank(old(known)), bank(r.doc), r.doc.entries[0]!.note, r.notes.length]).toEqual([498_000, 490_000, 498_000, 'vu', 1])
    expect(keepNewer(known, r.doc, NOW).doc).toBe(r.doc)
  })
  it('un retrait volontaire et une sauvegarde restaurée sont respectés', () => {
    const out = save(known, 'entries', { ...known.entries[0]!, refunds: [] }, at('2026-12-26'))
    expect(keepNewer(known, out, NOW).doc).toBe(out); expect(keepNewer(known, now, NOW).doc).toBe(now)
  })
})

describe('F12 et C30 : un nouveau tarif ne réécrit pas les échéances passées', () => {
  const today = '2026-12-10', d = save(home(), 'recurring', { ...recurring({ start: '2026-10-28' }), id: 'r' }, at(today)), r = d.recurring[0]!
  it('novembre garde 60 000, décembre passe à 75 000', () => {
    const x = save(d, 'recurring', { ...r, ...changeAmount(r, 75_000, '2026-12-01') }, at(today)), y = save(x, 'recurring', { ...x.recurring[0]!, ...changeAmount(x.recurring[0]!, 80_000, '2027-01-01') }, at(today))
    expect(pending(y, '2026-10-01', '2027-01-31').map((p) => p.amount)).toEqual([60_000, 60_000, 75_000, 80_000]); checkDoc(y)
    const { former: _f, ...bare } = y.recurring[0]!, lost = { ...y, recurring: [{ ...bare, history: [...bare.history, { at: NOW, action: 'modification' as const, before: {} }] }] }
    expect(keepNewer(y, lost, NOW).doc.recurring[0]!.former).toEqual(y.recurring[0]!.former)
  })
})

describe('F03 : une échéance en retard reste dans la projection', () => {
  const today = '2026-12-10', c = at(today)
  let d = save(home(), 'recurring', recurring({ start: '2026-11-30', end: '2026-11-30' }), c)
  for (const [day, n] of [['02', 1_000], ['03', 1_000], ['05', 1_000], ['08', 1_000], ['09', 80_000]] as const) d = save(d, 'entries', entry({ amount: n, date: '2026-12-' + day, categoryId: n > 1_000 ? 'cat-reparations' : 'cat-transport', payments: [pay(n, { date: '2026-12-' + day })] }), c)
  const total = (x: Doc) => { const p = monthEnd(x, today); return p.ok ? [p.f.total, p.f.committed] : null }
  it('C47 : 152 400 au lieu de 92 400, puis un seul comptage après paiement', () => {
    expect(total(d)).toEqual([152_400, 60_000])
    const paid = save(d, 'entries', { ...entryFrom(pending(d, '2026-01-01', today)[0]!), payments: [pay(60_000, { date: today })] }, c)
    expect(total(paid)).toEqual([152_400, 0])
  })
  it('le coach annonce le même retard', () => expect(plain(coach(d, today).advice.find((a) => a.id === 'echeances')!.title)).toContain('60 000 FCFA'))
})

it('F07 et C50 : « combien ai-je épargné » donne les versements, pas le solde du mois', () => {
  const c = at('2027-01-20'), d = save(home(), 'transfers', transfer({ date: '2027-01-10', sent: 100_000, received: 100_000, fees: 500 }), c), a = ask(d, 'Combien ai-je épargné ?', c.today)
  expect(a).toMatch(/^Épargne versée : 100 000 FCFA/); expect(a).toContain('200 000 FCFA')
})

it('F08 : deux achats isolés en deux mois ne font pas une prévision', () => {
  let d = home()
  for (const m of ['10', '11']) d = save(d, 'entries', entry({ amount: 2_000, date: `2026-${m}-01`, categoryId: 'cat-transport', payments: [pay(2_000, { date: `2026-${m}-01` })] }), D)
  expect(monthEnd(d, '2026-12-01').ok).toBe(false)
})

describe('F09 et F10 : dossier à copier', () => {
  let d = save(home(), 'entries', entry({ currency: 'CAD', amount: 10_000, payments: [pay(10_000, { accountAmount: 43_000 })] }), D)
  d = save(d, 'entries', entry({ currency: 'CAD', amount: 1_000, payments: [pay(1_000, { accountId: 'canada' })] }), D)
  const text = plain(dossier(d, D.today, 'Marqueur Fictif 0700000000', false))
  it('sépare les devises sans taux et le débit réel des factures', () => { for (const x of ['507 000 FCFA', '990,00 $ CA', '43 000 FCFA', '110,00 $ CA', '100,00 $ CA']) expect(text).toContain(x) })
  it('ne recopie pas la question par défaut', () => expect(text).not.toContain('Marqueur'))
})

it('F11 : un remboursement daté avant le paiement est refusé, un remboursement le mois suivant est accepté', () => {
  const make = (date: string) => save(home(), 'entries', entry({ payments: [pay(10_000)], refunds: [pay(8_000, { date })] }), at('2027-01-10'))
  expect(() => make('2026-11-02')).toThrow('avant'); expect(make('2027-01-05').entries.length).toBe(1)
})

it('F13 et C53 : le reste dû au 31 décembre se distingue du reste à ce jour', () => {
  const d = save(home(), 'entries', bill(50_000, 'cat-sante', { payments: [pay(20_000), pay(30_000, { date: '2027-01-08' })] }), at('2027-01-10')), v = monthView(d, '2026-12', '2027-01-10') as ReturnType<typeof monthView> & { unpaidAtClose?: { total: number } }
  expect([v.unpaidAtClose?.total, v.unpaid.total, v.spent.total]).toEqual([30_000, 0, 20_000])
})

describe('F22 et F26 : demandes mal comprises', () => {
  const d = save(plan(home(), 600_000, [['cat-sante', 65_000]]), 'entries', entry({ amount: 45_000, categoryId: 'cat-sante', payments: [pay(45_000)] }), D)
  it('Q06 : un plafond par jour, avec le nombre de jours', () => { const a = ask(d, 'Combien puis-je dépenser par jour ?'); expect(a).toContain('par jour'); expect(a).toContain('7 jours'); expect(a).toContain('2 857 FCFA') })
  it('Q13 : le mois affiché est comparé au mois cité', () => { const a = ask(d, 'Compare mes dépenses avec novembre'); expect(a).toContain('Décembre 2026 : 45 000'); expect(a).toContain('Novembre 2026'); expect(a).not.toContain('Octobre') })
  it('Q13 bis : deux mois cités, ou le mois dernier', () => {
    for (const q of ['Compare octobre et novembre', 'Compare novembre avec octobre']) { const a = ask(d, q); expect(a).toContain('Novembre 2026'); expect(a).toContain('Octobre 2026'); expect(a).not.toContain('Décembre') }
    expect(ask(d, 'Compare avec le mois dernier')).toContain('Décembre 2026 : 45 000'); expect(ask(d, 'Compare novembre')).toContain('Octobre 2026')
  })
  it('« que reste-t-il à payer » cite la facture hors budget', () => expect(ask(save(d, 'entries', bill(480_000, 'cat-divers'), D), 'Que reste-t-il à payer ?')).toContain('480 000 FCFA'))
  it('une enveloppe qui sert peut-être deux fois appelle une vérification', () => {
    const x = save(plan(home(), 200_000, [['cat-logement', 100_000]]), 'entries', bill(150_000, 'cat-logement'), D)
    expect(ask(x, 'Si je dépense 10 000 en loisirs ?')).toContain('À vérifier')
    // Le même achat dans le poste de la facture ne peut pas utiliser l'argent déjà promis.
    expect(ask(x, 'Si je dépense 10 000 en logement ?')).toContain('40 000 FCFA')
  })
  it('Q15 : sans prix, l’achat d’une voiture appelle une précision', () => expect(ask(d, 'Est-ce que je peux acheter une voiture ?')).toContain('prix'))
})
