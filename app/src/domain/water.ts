/**
 * L'eau du réseau et l'eau de boisson : deux lignes de budget distinctes, demandées par l'utilisateur, posées une seule fois.
 * L'ancienne ligne commune devient celle du réseau, sa jumelle est ajoutée à côté. Aucun paiement n'est déplacé,
 * les mois passés ou clôturés ne changent pas, et les deux montants restent modifiables comme les autres.
 */
import { addMonths, lastDay, monthOf } from './dates'
import { closureOf, findBudget, reviseBudget } from './budget'
import { save, setSettings, type Clock } from './commands'
import { emptyDoc } from './defaults'
import { dueOf, live } from './engine'
import { adoptBudget } from './quick'
import { changeAmount } from './recurring'
import type { Category, Doc } from './types'

export const WATER = 20_000, NETWORK = 'cat-eau', MINERAL = 'cat-eau-minerale'
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const isMineral = (s: string) => /\beaux?\b/.test(plain(s)) && /mineral|bouteille|potable|boisson|bonbonne/.test(plain(s)) && !/sodeci/.test(plain(s))
const isNetwork = (s: string) => /\bsodeci\b/.test(plain(s)) || (/\beaux?\b/.test(plain(s)) && !isMineral(s) && !/canada/.test(plain(s)))

export const awaitsWater = (doc: Doc) => !doc.settings.waterStart && live(doc.budgets).some((b) => b.currency === 'XOF')

/** Catégorie de départ de l'application, créée ou sortie de la corbeille si elle manque. */
function provide(doc: Doc, id: string, clock: Clock): Doc {
  const known = doc.categories.find((c) => c.id === id), fresh = emptyDoc().categories.find((c) => c.id === id)!
  if (known && !known.deletedAt && !known.archived) return doc
  if (known) { const { deletedAt: _d, ...r } = known; return { ...doc, categories: doc.categories.map((c) => (c.id === id ? { ...r, archived: false, updatedAt: clock.now, history: [...r.history, { at: clock.now, action: 'restauration' as const }] } : c)) } }
  return save(doc, 'categories', { id, name: fresh.name, kind: 'depense', nature: fresh.nature, obligatory: fresh.obligatory, archived: false }, clock)
}

export function splitWater(doc: Doc, given: Clock): { doc: Doc; done: boolean } {
  if (!awaitsWater(doc)) return { doc, done: false }
  const clock: Clock = { ...given, reason: 'Deux lignes distinctes : SODECI et eau minérale' }, now = monthOf(clock.today), start = closureOf(doc, now) ? addMonths(now, 1) : now
  const flag = (d: Doc) => setSettings(d, { waterStart: true })
  let next = start === now ? adoptBudget(doc, now, 'XOF', clock) : doc
  const planned = new Set(live(next.budgets).filter((b) => b.currency === 'XOF' && b.month >= start).flatMap((b) => b.lines.filter((l) => l.revised > 0).map((l) => l.categoryId)))
  const usable = live(next.categories).filter((c) => c.kind === 'depense' && !c.archived && c.id !== 'cat-ca-eau')
  // Un poste créé par le foyer et déjà budgété passe avant celui de l'application.
  const first = (l: Category[]) => l.find((c) => planned.has(c.id)) ?? l[0]
  const network = first(usable.filter((c) => /\bsodeci\b/.test(plain(c.name)))) ?? first(usable.filter((c) => isNetwork(c.name)))
  let mineral = first(usable.filter((c) => c.id !== network?.id && isMineral(c.name)))
  // Un poste « Eau » à côté d'un poste « SODECI » désignait déjà l'eau de boisson.
  const beside = mineral ? undefined : usable.find((c) => c.id !== network?.id && planned.has(c.id) && isNetwork(c.name) && !/sodeci/.test(plain(c.name)))
  if (beside) { next = save(next, 'categories', { ...beside, name: 'Eau minérale' }, clock); mineral = beside }
  if (!network) next = provide(next, NETWORK, clock)
  if (!mineral) next = provide(next, MINERAL, clock)
  const a = network?.id ?? NETWORK, b = mineral?.id ?? MINERAL
  if (network?.name === 'SODECI / Eau' && !usable.some((c) => c.id !== a && plain(c.name) === 'sodeci')) next = save(next, 'categories', { ...network, name: 'SODECI' }, clock)

  // Échéances régulières : chacune suit sa ligne. Un rythme autre que mensuel, ou plusieurs charges sur la même ligne, restent au choix du foyer.
  for (const r of live(next.recurring)) if (r.categoryId === a && !r.archived && isMineral(r.title)) next = save(next, 'recurring', { ...r, categoryId: b }, clock)
  for (const id of [a, b]) {
    const bills = live(next.recurring).filter((r) => r.kind === 'depense' && r.categoryId === id && r.currency === 'XOF' && !r.archived && (!r.end || r.end >= start + '-01')), [r] = bills
    if (!r || bills.length > 1 || r.frequency !== 'mensuel') continue
    const title = r.title === 'SODECI / Eau' ? 'SODECI' : r.title
    next = save(next, 'recurring', { ...r, title, ...changeAmount(r, WATER, start + '-01') }, clock)
    for (const e of live(next.entries)) if (e.recurringId === r.id && !e.payments.length && e.amount !== WATER && dueOf(e) >= start + '-01' && dueOf(e) <= lastDay(addMonths(start, 1))) next = save(next, 'entries', { ...e, amount: WATER }, clock)
  }
  for (const x of live(next.budgets).filter((y) => y.currency === 'XOF' && y.month >= start)) {
    const current = findBudget(next, x.month, 'XOF')!, lines = current.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised })), rest = lines.filter((l) => l.categoryId !== a && l.categoryId !== b), at = lines.findIndex((l) => l.categoryId === a)
    const where = at < 0 ? rest.length : lines.slice(0, at).filter((l) => l.categoryId !== b).length
    next = save(next, 'budgets', reviseBudget(current, x.month, 'XOF', current.income.revised, [...rest.slice(0, where), { categoryId: a, amount: WATER }, { categoryId: b, amount: WATER }, ...rest.slice(where)]), clock)
  }
  return { doc: flag(next), done: true }
}
