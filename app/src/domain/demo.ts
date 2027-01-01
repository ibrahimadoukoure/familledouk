/** Foyer entièrement fictif, pour découvrir l'application. Il n'est jamais écrit sur l'appareil. */
import { addDays, addMonths, lastDay, monthOf, type ISODate } from './dates'
import { emptyDoc } from './defaults'
import { reviseBudget } from './budget'
import { save, type Clock } from './commands'
import { entryFrom } from './recurring'
import type { CollectionName, Doc, Draft, Entry, RecordOf } from './types'

export function demoDoc(today: ISODate): Doc {
  const clock: Clock = { today, now: today + 'T09:00:00.000Z' }
  const month = monthOf(today), first = addMonths(month, -5)
  let doc = emptyDoc()
  const put = <K extends CollectionName>(name: K, draft: Draft<RecordOf<K>>, at: Clock = clock) => { doc = save(doc, name, draft, at) }
  const account = (id: string, name: string, type: 'banque' | 'especes' | 'mobile' | 'epargne' | 'placement', opening: number, currency: 'XOF' | 'CAD' = 'XOF') =>
    put('accounts', { id, name, type, currency, opening, openingDate: first + '-01', ownerId: 'mem-commun', archived: false })
  account('d-banque', 'Compte courant', 'banque', 420_000); account('d-momo', 'Mobile Money', 'mobile', 60_000); account('d-cash', 'Espèces', 'especes', 45_000)
  account('d-ca', 'Compte Canada', 'banque', 85_000, 'CAD'); account('d-epargne', 'Installation Canada', 'epargne', 900_000); account('d-urgence', 'Fonds d’urgence', 'epargne', 350_000)
  put('rates', { date: addDays(today, -3), xofPerCad: '410', source: 'Taux fictif de démonstration' })
  put('goals', { name: 'Installation Canada', kind: 'projet', accountId: 'd-epargne', target: 5_000_000, end: addMonths(month, 14), priority: 'haute', note: '', archived: false })
  put('goals', { name: 'Fonds d’urgence', kind: 'projet', accountId: 'd-urgence', target: 1_500_000, priority: 'normale', note: '', archived: false })

  const rec = (id: string, kind: 'depense' | 'revenu', title: string, categoryId: string, amount: number, day: string, memberId: string, o: Partial<Draft<RecordOf<'recurring'>>> = {}) =>
    put('recurring', { id, kind, title, categoryId, amount, currency: 'XOF', memberId, accountId: 'd-banque', method: 'Virement', frequency: 'mensuel', every: 1, unit: 'mois',
      start: `${first}-${day}`, nature: 'fixe', obligatory: kind === 'depense', skipped: [], archived: false, note: '', ...o })
  rec('d-s1', 'revenu', 'Salaire de Monsieur', 'rev-1', 620_000, '02', 'mem-1'); rec('d-s2', 'revenu', 'Salaire de Madame', 'rev-1', 480_000, '03', 'mem-2')
  rec('d-loyer', 'depense', 'Loyer', 'cat-logement', 220_000, '05', 'mem-commun'); rec('d-cie', 'depense', 'CIE', 'cat-electricite', 35_000, '12', 'mem-commun', { method: 'Orange Money', accountId: 'd-momo' })
  rec('d-aide', 'depense', 'Aide-ménagère', 'cat-menage', 60_000, '28', 'mem-commun', { method: 'Espèces' }); rec('d-net', 'depense', 'Internet', 'cat-internet', 25_000, '15', 'mem-commun')

  const spend = (title: string, categoryId: string, amount: number, date: ISODate, accountId = 'd-banque', o: Partial<Draft<Entry>> = {}) => {
    if (date > today) return
    const c = doc.categories.find((x) => x.id === categoryId)!
    put('entries', { kind: 'depense', title, amount, currency: 'XOF', categoryId, memberId: 'mem-commun', date, nature: c.nature, obligatory: c.obligatory, unplanned: false, note: '',
      payments: [{ id: crypto.randomUUID(), date, accountId, amount, accountAmount: amount, method: accountId === 'd-cash' ? 'Espèces' : 'Carte bancaire' }], ...o })
  }
  const vary = [0, 9_500, -6_000, 14_000, 4_500, -3_000]
  for (let i = 0; i < 6; i++) {
    const m = addMonths(first, i), v = vary[i]!
    for (const r of doc.recurring) {
      const date = `${m}-${r.start.slice(8)}`
      if (date > today) continue
      const amount = r.id === 'd-cie' ? 35_000 + v : r.amount
      put('entries', { ...entryFrom({ recurring: r, date, amount }), amount, payments: [{ id: crypto.randomUUID(), date, accountId: r.accountId, amount, accountAmount: amount, method: r.method }] })
    }
    const top = `${m}-04`
    if (top <= today) {
      put('transfers', { fromId: 'd-banque', toId: 'd-momo', date: top, sent: 90_000, fees: 500, received: 90_000, rateSource: '', note: '' })
      put('transfers', { fromId: 'd-banque', toId: 'd-cash', date: top, sent: 110_000, fees: 0, received: 110_000, rateSource: '', note: '' })
      put('transfers', { fromId: 'd-banque', toId: 'd-epargne', date: top, sent: 150_000 + i * 10_000, fees: 0, received: 150_000 + i * 10_000, rateSource: '', note: '' })
      put('transfers', { fromId: 'd-banque', toId: 'd-urgence', date: top, sent: 40_000, fees: 0, received: 40_000, rateSource: '', note: '' })
    }
    spend('Marché de la semaine', 'cat-marche', 62_000 + v, `${m}-06`, 'd-cash'); spend('Supermarché', 'cat-alimentation', 74_000 + 2 * v, `${m}-09`)
    spend('SODECI', 'cat-eau', 14_000 + Math.round(v / 3), `${m}-10`, 'd-momo'); spend('Carburant', 'cat-carburant', 45_000, `${m}-11`)
    spend('Pharmacie', 'cat-pharmacie', 9_000 + Math.abs(v), `${m}-08`, 'd-momo'); spend('Sortie en famille', 'cat-loisirs', 38_000 + v, `${m}-14`)
    spend('Courses de fin de mois', 'cat-alimentation', 16_000 + v, `${m}-23`); spend('Taxi', 'cat-transport', 4_000, `${m}-26`, 'd-cash')
  }
  spend('Réparation voiture', 'cat-reparations', 85_000, addDays(today, -1) >= month + '-01' ? addDays(today, -1) : today, 'd-banque', { payments: [{ id: 'd-part', date: today, accountId: 'd-banque', amount: 40_000, accountAmount: 40_000, method: 'Virement' }], due: lastDay(month), unplanned: true })
  const lines = Object.entries({ 'cat-logement': 220_000, 'cat-electricite': 35_000, 'cat-eau': 20_000, 'cat-eau-minerale': 20_000, 'cat-menage': 60_000, 'cat-alimentation': 145_000, 'cat-transport': 50_000, 'cat-sante': 65_000, 'cat-loisirs': 40_000, 'cat-internet': 25_000 }).map(([categoryId, amount]) => ({ categoryId, amount }))
  // Suivi commencé ce mois-ci : les premières échéances tombent le mois suivant.
  const ahead = addMonths(month, 1)
  put('debts', { kind: 'dette', name: 'Prêt pour la voiture', currency: 'XOF', amount: 600_000, payments: [], share: 75_000, every: 'mensuel', first: ahead + '-10', note: '', archived: false })
  put('debts', { kind: 'tontine', name: 'Tontine du quartier', currency: 'XOF', amount: 150_000, payments: [], share: 25_000, every: 'mensuel', first: ahead + '-15', rounds: 12, turn: 9, note: '', archived: false })
  put('budgets', reviseBudget(undefined, month, 'XOF', 1_130_000, lines))
  return doc
}
