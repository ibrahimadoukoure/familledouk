/**
 * L'eau du réseau et l'eau de boisson : deux lignes de budget distinctes, demandées par l'utilisateur, posées une seule fois.
 * L'ancienne ligne commune devient celle du réseau, sa jumelle est ajoutée à côté. Aucun paiement n'est déplacé,
 * les mois passés ou clôturés ne changent pas, et les deux montants restent modifiables comme les autres.
 */
import { addMonths, lastDay, monthOf, type Month } from './dates'
import { closureOf, findBudget, reviseBudget } from './budget'
import { save, setSettings, type Clock } from './commands'
import { emptyDoc } from './defaults'
import { dueOf, live } from './engine'
import { adoptBudget } from './quick'
import { changeAmount } from './recurring'
import { keepReport } from './report'
import type { Budget, Category, Doc } from './types'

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
  // Un poste archivé garde son nom : il ressort plutôt que d'empêcher la mise à jour.
  const shelved = live(next.categories).filter((c) => c.kind === 'depense' && c.archived)
  let network: Category | undefined = first(usable.filter((c) => /\bsodeci\b/.test(plain(c.name)))) ?? first(usable.filter((c) => isNetwork(c.name)))
  let mineral: Category | undefined = first(usable.filter((c) => c.id !== network?.id && isMineral(c.name)))
  // Un poste « Eau » à côté d'un poste « SODECI » désignait déjà l'eau de boisson.
  const beside = mineral ? undefined : usable.find((c) => c.id !== network?.id && planned.has(c.id) && isNetwork(c.name) && !/sodeci/.test(plain(c.name)))
  if (beside) { next = save(next, 'categories', { ...beside, name: shelved.some((c) => plain(c.name) === 'eau minerale') ? 'Eau minérale (boisson)' : 'Eau minérale' }, clock); mineral = beside }
  const revive = (test: (s: string) => boolean) => { const c = shelved.find((x) => test(x.name)); if (c) next = save(next, 'categories', { ...c, archived: false }, clock); return c }
  network ??= revive((n) => /\bsodeci\b/.test(plain(n)))
  mineral ??= revive(isMineral)
  if (!network) next = provide(next, NETWORK, clock)
  if (!mineral) next = provide(next, MINERAL, clock)
  const a = network?.id ?? NETWORK, b = mineral?.id ?? MINERAL
  if (network?.name === 'SODECI / Eau' && !live(next.categories).some((c) => c.id !== a && plain(c.name) === 'sodeci')) next = save(next, 'categories', { ...network, name: 'SODECI' }, clock)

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

const hasMineral = (doc: Doc, b: Budget) => b.lines.some((l) => l.revised > 0 && isMineral(doc.categories.find((c) => c.id === l.categoryId)?.name ?? ''))
/** Le mois en cours ou un mois déjà préparé, non clôturé, n'a pas de montant pour l'eau minérale. */
const without = (doc: Doc, from: Month) => live(doc.budgets).filter((b) => b.currency === 'XOF' && b.month >= from && !closureOf(doc, b.month) && !hasMineral(doc, b))
/** Décembre 2026, déjà passé : le foyer a demandé que la ligne y figure aussi, clôturé ou non. */
const FIRST: Month = '2026-12'
const firstMonth = (doc: Doc, now: Month) => { const b = now > FIRST ? findBudget(doc, FIRST, 'XOF') : undefined; return b && !hasMineral(doc, b) ? b : undefined }
export const awaitsMineral = (doc: Doc) => !doc.settings.mineralStart && live(doc.budgets).some((b) => b.currency === 'XOF')
export const lacksMineral = (doc: Doc, today: string) => without(doc, monthOf(today)).length > 0 || !!firstMonth(doc, monthOf(today))

/** Place la ligne juste après celle du réseau. */
const placed = <T extends { categoryId: string }>(doc: Doc, lines: T[], line: T): T[] => {
  const rest = lines.filter((l) => l.categoryId !== line.categoryId), at = rest.findIndex((l) => isNetwork(doc.categories.find((c) => c.id === l.categoryId)?.name ?? ''))
  return [...rest.slice(0, at < 0 ? rest.length : at + 1), line, ...rest.slice(at < 0 ? rest.length : at + 1)]
}

/**
 * Demande du foyer : l'eau minérale figure au budget, pour 20 000 FCFA. Une seule fois, et seulement là où elle manque.
 * Un montant déjà choisi reste tel quel. La ligne du réseau, les paiements, les versements et les clôtures ne sont pas touchés.
 */
export function addMineral(doc: Doc, given: Clock): { doc: Doc; added: boolean } {
  if (!awaitsMineral(doc)) return { doc, added: false }
  const clock: Clock = { ...given, reason: 'Eau minérale ajoutée au budget' }, now = monthOf(clock.today), start = closureOf(doc, now) ? addMonths(now, 1) : now
  let next = start === now ? adoptBudget(doc, now, 'XOF', clock) : doc
  const missing = without(next, start), past = firstMonth(next, now)
  if (missing.length || past) {
    const known = live(next.categories).filter((c) => c.kind === 'depense' && isMineral(c.name)), mine = known.find((c) => !c.archived) ?? known[0]
    if (mine?.archived) next = save(next, 'categories', { ...mine, archived: false }, clock)
    if (!mine) next = provide(next, MINERAL, clock)
    const id = mine?.id ?? MINERAL
    for (const b of missing) next = save(next, 'budgets', reviseBudget(b, b.month, 'XOF', b.income.revised, placed(next, b.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised })), { categoryId: id, amount: WATER })), clock)
    if (past) {
      // Un budget passé est figé pour toute autre saisie : cette seule ligne y entre, avec sa trace.
      const old = past.lines.find((l) => l.categoryId === id)
      const b: Budget = { ...past, updatedAt: clock.now, lines: placed(next, past.lines, { categoryId: id, initial: old?.initial ?? 0, revised: WATER }),
        changes: [...(past.changes ?? []), { id: `eau-${past.month}`, at: clock.now, categoryId: id, from: 0, to: WATER, reason: clock.reason!, ...(clock.by ? { by: clock.by } : {}) }],
        history: [...past.history, { at: clock.now, action: 'modification', before: { lines: past.lines }, ...(clock.by ? { by: clock.by } : {}) }] }
      next = { ...next, budgets: next.budgets.map((x) => (x.id === b.id ? b : x)) }
      if (closureOf(next, past.month)) next = keepReport(next, past.month, clock)
    }
  }
  return { doc: setSettings(next, { mineralStart: true }), added: missing.length > 0 || !!past }
}
