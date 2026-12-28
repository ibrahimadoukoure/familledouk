import { describe, expect, it } from 'vitest'
import { reviseBudget } from '../../src/domain/budget'
import { remove, save } from '../../src/domain/commands'
import { emptyDoc } from '../../src/domain/defaults'
import { balance, live } from '../../src/domain/engine'
import { compare, reunite, type Choice, type Reunion } from '../../src/domain/reunite'
import type { Doc } from '../../src/domain/types'
import { D, entry, home, pay, recurring, transfer } from './helpers'

const all = (r: Reunion): Choice => ({ ids: new Set(r.candidates.filter((c) => !c.twin).map((c) => c.id)), accounts: Object.fromEntries(r.accounts.map((a) => [a.account.id, a.to])), plans: r.plans })
/** Budget tenu à part sur un second téléphone, avec ses propres identifiants de compte. */
function apart(): Doc {
  const d = save(emptyDoc(), 'accounts', { id: 'autre', name: 'Porte-monnaie', type: 'especes', currency: 'XOF', opening: 30_000, openingDate: '2026-10-01', ownerId: 'mem-2', archived: false }, D)
  return save(d, 'entries', entry({ id: 'e1', title: 'Pharmacie', amount: 4_500, categoryId: 'cat-pharmacie', payments: [pay(4_500, { id: 'p', accountId: 'autre' })] }), D)
}
const sold = (d: Doc, id: string) => balance(d, d.accounts.find((a) => a.id === id)!, D.today)

describe('Réunir deux budgets du foyer', () => {
  it('ajoute les saisies de l’autre téléphone sur le compte du foyer, sans toucher au reste', () => {
    const mine = save(home(), 'entries', entry({ title: 'Marché', amount: 7_000, payments: [pay(7_000)] }), D), r = compare(mine, apart())
    expect(r.candidates).toHaveLength(1); expect(r.accounts[0]).toMatchObject({ to: 'caisse' })
    const out = reunite(mine, apart(), all(r), D)
    expect(out).toMatchObject({ added: 1, refused: [] }); expect(sold(out.doc, 'caisse')).toBe(45_500); expect(sold(out.doc, 'courant')).toBe(sold(mine, 'courant'))
    for (const e of mine.entries) expect(out.doc.entries).toContainEqual(e)
    expect(out.doc.accounts).toEqual(mine.accounts)
  })
  it('rejouée, la même réunion n’ajoute rien', () => {
    const one = reunite(home(), apart(), all(compare(home(), apart())), D).doc, again = compare(one, apart())
    expect(again).toMatchObject({ candidates: [], known: 1 }); expect(reunite(one, apart(), all(again), D).doc).toBe(one)
  })
  it('signale un doublon probable et ne l’ajoute que s’il est choisi', () => {
    const mine = save(home(), 'entries', entry({ title: 'Pharmacie du quartier', amount: 4_500, categoryId: 'cat-pharmacie', payments: [pay(4_500)] }), D), r = compare(mine, apart())
    expect(r.candidates[0]!.twin).toBe('Une saisie semblable existe déjà'); expect(reunite(mine, apart(), all(r), D).doc).toBe(mine)
    expect(live(reunite(mine, apart(), { ...all(r), ids: new Set(['e1']) }, D).doc.entries)).toHaveLength(2)
  })
  it('même origine : seuls les paiements ajoutés depuis sont repris', () => {
    const base = save(home(), 'entries', entry({ id: 'f', title: 'Facture', amount: 20_000, payments: [pay(5_000, { id: 'p1' })] }), D), f = base.entries[0]!
    const other = save(base, 'entries', { ...f, payments: [...f.payments, pay(6_000, { id: 'p2' })] }, D), r = compare(base, other)
    expect(r.candidates).toMatchObject([{ amount: 6_000 }])
    const out = reunite(base, other, all(r), D).doc; expect(out.entries).toHaveLength(1); expect(out.entries[0]!.payments.map((p) => p.id)).toEqual(['p1', 'p2'])
    // Le foyer a soldé la facture entre-temps : le paiement de l'autre téléphone n'est pas perdu.
    const paid = save(base, 'entries', { ...f, payments: [...f.payments, pay(15_000, { id: 'p3' })] }, D), more = reunite(paid, other, all(compare(paid, other)), D).doc
    expect(live(more.entries).map((e) => e.amount)).toEqual([20_000, 6_000]); expect(compare(more, other).candidates).toEqual([])
  })
  it('une saisie supprimée par le foyer ne revient pas d’office', () => {
    const one = reunite(home(), apart(), all(compare(home(), apart())), D).doc, gone = remove(one, 'entries', 'e1', D), r = compare(gone, apart())
    expect(r.candidates[0]!.twin).toBe('Supprimée dans ce budget'); expect(reunite(gone, apart(), all(r), D).doc).toBe(gone)
    const back = reunite(gone, apart(), { ...all(r), ids: new Set(['e1']) }, D).doc; expect(live(back.entries)).toHaveLength(1); expect(compare(back, apart()).candidates).toEqual([])
  })
  it('échéance et salaire déjà enregistrés ici : signalés, jamais comptés deux fois', () => {
    const base = save(home(), 'recurring', recurring({ id: 'r', start: '2026-12-05' }), D)
    const due = (id: string): Doc => save(base, 'entries', entry({ id, title: 'Aide-ménagère', amount: 60_000, categoryId: 'cat-menage', recurringId: 'r', occurrence: '2026-12-05', payments: [pay(60_000)] }), D)
    const r = compare(due('a'), due('b')); expect(r.candidates[0]!.twin).toBe('Cette échéance est déjà enregistrée')
    const wage = (id: string, amount: number) => save(home(), 'entries', entry({ id, kind: 'revenu', title: 'Salaire', amount, categoryId: 'rev-1', memberId: 'mem-2', payments: [pay(amount)] }), D)
    expect(compare(wage('x', 100_000), wage('y', 120_000)).candidates[0]!.twin).toBe('Un salaire est déjà reçu ce mois-ci')
  })
  it('compte, catégorie et personne inconnus sont créés, avec le solde de départ', () => {
    let o = save(apart(), 'categories', { id: 'perso', name: 'Couture', kind: 'depense', nature: 'variable', obligatory: false, archived: false }, D)
    o = save(o, 'members', { id: 'm9', name: 'Tante', common: false }, D)
    o = save(o, 'accounts', { id: 'mm', name: 'courant', type: 'mobile', currency: 'XOF', opening: 9_000, openingDate: '2026-10-01', ownerId: 'm9', archived: false }, D)
    o = save(o, 'entries', entry({ id: 'e2', title: 'Tissu', amount: 2_000, categoryId: 'perso', memberId: 'm9', payments: [pay(2_000, { accountId: 'mm' })] }), D)
    o = save(o, 'transfers', transfer({ id: 't1', fromId: 'mm', toId: 'autre', sent: 1_000, received: 1_000 }), D)
    const c = all(compare(home(), o)), out = reunite(home(), o, { ...c, accounts: { ...c.accounts, mm: '' } }, D)
    expect(out.added).toBe(3); const made = out.doc.accounts.find((a) => a.id === 'mm')!; expect(made.name).toBe('courant (2)'); expect(sold(out.doc, 'mm')).toBe(6_000); expect(sold(out.doc, 'caisse')).toBe(46_500)
  })
  it('saisie refusée par les règles : nommée, et rien d’autre n’est perdu', () => {
    const early = save(home(), 'accounts', { ...home().accounts.find((a) => a.id === 'caisse')!, openingDate: '2026-12-20' }, D), out = reunite(early, apart(), all(compare(early, apart())), D)
    expect(out.added).toBe(0); expect(out.refused[0]!.name).toBe('Pharmacie'); expect(out.doc).toBe(early)
  })
  it('budget partagé encore vide : les prévisions sont reprises aussi', () => {
    let o = save(apart(), 'recurring', recurring({ id: 'r', accountId: 'autre' }), D)
    o = save(o, 'budgets', reviseBudget(undefined, '2026-12', 'XOF', 200_000, [{ categoryId: 'cat-menage', amount: 60_000 }]), D)
    const r = compare(emptyDoc(), o); expect(r.plans).toBe(true)
    const out = reunite(emptyDoc(), o, all(r), D).doc; expect(out.budgets).toHaveLength(1); expect(out.recurring[0]!.accountId).toBe('autre'); expect(sold(out, 'autre')).toBe(25_500)
    expect(compare(home(), o).plans).toBe(true); expect(compare(out, o).plans).toBe(false)
  })
})
