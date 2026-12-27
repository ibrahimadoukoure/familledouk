import { describe, expect, it } from 'vitest'
import { save, setSettings } from '../../src/domain/commands'
import { checkDoc } from '../../src/domain/check'
import { monthView } from '../../src/domain/engine'
import { reply } from '../../src/domain/assistant'
import { digits } from '../../src/domain/spoken'
import { train } from '../../src/domain/classify'
import { coach, handled, weekOf } from '../../src/domain/coach'
import { monthEnd } from '../../src/domain/forecast'
import { readReceipt } from '../../src/domain/receipt'
import { elsewhere, living, PARITY } from '../../src/domain/living'
import { dossier } from '../../src/domain/dossier'
import { reviseBudget } from '../../src/domain/budget'
import { merge } from '../../src/domain/merge'
import type { Doc } from '../../src/domain/types'
import { D, entry, home, pay } from './helpers'

const M = '2026-12'
/** Dépense payée, à la date et dans le poste donnés. */
const spend = (d: Doc, date: string, amount: number, categoryId = 'cat-alimentation', title = 'Courses', more = {}) => save(d, 'entries', entry({ title, amount, categoryId, date, payments: [pay(amount, { date })], ...more }), D)
const income = (d: Doc, date: string, amount: number) => save(d, 'entries', entry({ kind: 'revenu', title: 'Salaire', amount, categoryId: d.categories.find((c) => c.kind === 'revenu')!.id, date, payments: [pay(amount, { date })] }), D)
const ask = (d: Doc, q: string, last = null as Parameters<typeof reply>[4]) => reply(d, q, M, D.today, last)

describe('Nombres dictés', () => {
  it.each([['taxi deux mille cinq cents', 'taxi 2500'], ['quatre-vingt-dix-sept mille', '97000'], ['un million deux cent mille', '1200000'], ['un poulet et une baguette', 'un poulet et une baguette']])('« %s » donne « %s »', (t, x) => expect(digits(t).replace(/\s+/g, ' ').trim()).toBe(x))
})

describe('Dépenses écrites ou dictées', () => {
  const d = home(), drafts = (q: string) => ask(d, q).drafts?.map((x) => [x.label, x.amount.replace(/\s/g, ''), x.categoryId, x.date])
  it('sépare plusieurs dépenses et garde chaque montant', () => expect(drafts('Taxi 2 500 et courses 15 000')).toEqual([['Taxi', '2500', 'cat-transport', D.today], ['Courses', '15000', 'cat-alimentation', D.today]]))
  it('ne coupe pas « pain et lait » et ignore les doses', () => { expect(drafts('pain et lait 2 mille')).toHaveLength(1); expect(drafts('pharmacie doliprane 500 mg 3 000 hier')).toEqual([['Pharmacie doliprane 500 mg', '3000', 'cat-pharmacie', '2026-12-24']]) })
  it('laisse le poste vide au lieu de le deviner', () => expect(ask(d, 'truc bizarre 5000').drafts![0]).toMatchObject({ categoryId: '', learned: false }))
  it('refuse une dépense à venir, un revenu, des décimales en FCFA et deux devises', () => { for (const q of ['facture à payer 5000', 'salaire 500000', 'courses 85,25', 'courses 50 $ et 3000 fcfa']) { const r = ask(d, q); expect(r.drafts).toBeUndefined(); expect(r.head).toBe('Précision nécessaire') } })
  it('ne modifie jamais le budget en répondant', () => { const x = JSON.stringify(d); for (const q of ['Taxi 2500', 'Mon solde', 'Anomalies', 'Si on réduit les loisirs de 50 %']) ask(d, q); expect(JSON.stringify(d)).toBe(x) })
  it('apprend un poste des saisies précédentes', () => {
    let k = home(); for (const day of ['02', '05', '09']) k = spend(k, `2026-12-${day}`, 3000, 'cat-loisirs', 'Kermesse Zogbo')
    expect(train(k).predict('kermesse zogbo')).toMatchObject({ id: 'cat-loisirs', learned: true }); expect(train(home()).predict('kermesse zogbo')).toBeNull()
  })
})

describe('Questions', () => {
  let d = home(); d = income(d, '2026-12-01', 600_000); d = spend(d, '2026-12-05', 30_000, 'cat-sante', 'Clinique'); d = spend(d, '2026-11-05', 12_000, 'cat-sante', 'Clinique')
  it('chiffre un poste, puis suit la question suivante', () => { const a = ask(d, 'Combien pour la santé ?'); expect(a.head).toMatch(/30\s000/); expect(ask(d, 'Et le mois dernier ?', a.talk).head).toMatch(/12\s000/) })
  it('renvoie vers le dossier ce que des calculs ne peuvent pas trancher', () => expect(ask(d, 'Vaut-il mieux acheter une maison ou louer à Montréal avec un prêt ?').beyond).toBe(true))
})

describe('Prévision de fin de mois', () => {
  it('se tait sans historique ni saisies suffisantes', () => expect(monthEnd(spend(home(), '2026-12-02', 5_000), D.today).ok).toBe(false))
  it('ajoute au payé les charges connues, sans les compter deux fois', () => {
    let d = income(home(), '2026-12-01', 600_000)
    for (const m of ['10', '11']) { d = spend(d, `2026-${m}-05`, 60_000); d = spend(d, `2026-${m}-06`, 40_000); d = spend(d, `2026-${m}-28`, 40_000) }
    d = spend(d, '2026-12-05', 100_000); d = save(d, 'entries', entry({ title: 'Facture', amount: 25_000, categoryId: 'cat-electricite', date: '2026-12-29', payments: [] }), D)
    const p = monthEnd(d, D.today); if (!p.ok) throw new Error(p.why)
    // Rythme identique aux mois passés : 100 000 payés, 25 000 de facture, 40 000 encore attendus.
    expect([p.f.spent, p.f.committed, p.f.coming, p.f.total, p.f.left]).toEqual([100_000, 25_000, 40_000, 165_000, 435_000])
    expect(monthView(d, M, D.today).spent.total).toBe(100_000)
  })
})

describe('Coach de la semaine', () => {
  it('commence le lundi', () => expect([weekOf('2026-12-25'), weekOf('2026-12-27'), weekOf('2026-12-28')]).toEqual(['2026-12-21', '2026-12-21', '2026-12-28']))
  it('signale l’enveloppe dépassée avec son montant exact', () => {
    const d = spend(save(home(), 'budgets', reviseBudget(undefined, M, 'XOF', 0, [{ categoryId: 'cat-alimentation', amount: 50_000 }]), D), '2026-12-05', 62_000)
    const a = coach(d, D.today).advice.find((x) => x.id === 'depasse:cat-alimentation')!; expect(a.tone).toBe('alerte'); expect(a.title).toMatch(/12\s000/)
  })
  it('garde les conseils traités pour la semaine seulement, y compris après contrôle et fusion', () => {
    const base = home(), d = setSettings(base, { coach: { week: '2026-12-21', done: ['reserve', 'echeances'] } }); expect(handled(checkDoc(structuredClone(d)), '2026-12-21')).toEqual(['reserve', 'echeances']); expect(handled(d, '2026-12-28')).toEqual([])
    expect(handled(merge(base, d, spend(base, '2026-12-05', 1_000), D.now).doc, '2026-12-21')).toEqual(['reserve', 'echeances']); expect(() => checkDoc({ ...structuredClone(d), settings: { ...d.settings, coach: { week: 'x', done: [1] } } })).toThrow()
  })
})

describe('Lecture d’un reçu', () => {
  const T = D.today
  it('retient le total payé, pas les espèces données ni la monnaie', () => {
    const r = readReceipt('SUPERETTE LES PALMIERS\nTel 07 00 00 00\nTicket 004512\n24/12/2026 18:42\nRIZ 5KG  4 750\nPOULET x2  9 950\nTVA 18%  2 242\nTOTAL A PAYER 14 700 FCFA\nESPECES 20 000\nMONNAIE RENDUE 5 300', 'XOF', T)
    expect(r).toMatchObject({ amount: 14_700, date: '2026-12-24', shop: 'Superette les palmiers', currency: 'XOF' }); expect(r.others).not.toContain(4_512)
  })
  it('lit un reçu canadien avec taxes', () => expect(readReceipt('MARCHE DU PLATEAU\nDATE 2026-12-23\nLAIT 4.79\nSOUS-TOTAL 25.55\nTPS 5% 0.60\nTVQ 9.975% 1.20\nTOTAL $ 27.35\nINTERAC 27.35', 'XOF', T)).toMatchObject({ amount: 2_735, date: '2026-12-23', currency: 'CAD' }))
  it('n’invente ni montant ni date', () => { expect(readReceipt('Merci de votre visite', 'XOF', T)).toMatchObject({ amount: null, others: [], date: null }); expect(readReceipt('Boutique\n24/12/2031\nTOTAL 5 000', 'XOF', T).date).toBeNull() })
})

describe('Coût de la vie', () => {
  let d = income(home(), '2026-11-01', 1_000_000); d = spend(d, '2026-11-05', 400_000, 'cat-logement', 'Loyer'); d = spend(d, '2026-11-06', 100_000)
  it('calcule les parts et le seuil du logement', () => {
    const v = living(d, 'CA', D.today)!; expect(v.rows.find((r) => r.group === 'logement')!.share).toBe(800); expect(v.rows.find((r) => r.group === 'alimentation')!.share).toBe(200); expect(v.housing).toMatchObject({ share: 400, ok: false })
  })
  it('ne donne de repère ivoirien que pour l’alimentation, seul poste sourcé', () => expect(living(d, 'CI', D.today)!.rows.filter((r) => r.ref !== null).map((r) => [r.group, r.ref])).toEqual([['alimentation', 463]]))
  it('distingue pouvoir d’achat et taux de change, sans taux inventé', () => { const e = elsewhere(d, 1_000_000, 'XOF', D.today); expect(e.same).toBe(Math.round((1_000_000 / Number(PARITY)) * 100)); expect([e.rate ?? null, e.exchanged]).toEqual([null, null]) })
})

describe('Dossier pour une IA externe', () => {
  it('ne contient ni nom, ni compte, ni intitulé, ni note', () => {
    let d = income(home(), '2026-12-01', 612_345); d = spend(d, '2026-12-05', 31_234, 'cat-sante', 'Clinique Secrète', { note: 'Note privée' })
    d = save(d, 'accounts', { id: 'x', name: 'Banque Confidentielle', type: 'banque', currency: 'XOF', opening: 1, openingDate: '2026-10-01', ownerId: 'mem-commun', archived: false }, D)
    const t = dossier(d, D.today, 'Ma question ?', true, true); expect(dossier(d, D.today, 'Ma question ?', true)).not.toContain('Ma question'); expect(t).toContain('Ma question ?'); expect(t).not.toMatch(/Secrète|privée|Confidentielle|courant\b.*500|612\s?345|31\s?234/)
    for (const m of d.members) expect(t).not.toContain(m.name)
  })
})
