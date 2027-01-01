/** Montants de départ du foyer. Ils sont proposés une seule fois : tout choix de l'utilisateur les remplace définitivement. */
import { monthOf } from './dates'
import { closureOf, findBudget, reviseBudget } from './budget'
import { save, setSettings, type Clock } from './commands'
import { emptyDoc } from './defaults'
import { live } from './engine'
import type { Budget, Doc } from './types'

export const HEALTH = 'cat-sante', HEALTH_START = 65_000
const inHealth = (doc: Doc, id: string) => id === HEALTH || doc.categories.find((c) => c.id === id)?.parentId === HEALTH
const usable = (doc: Doc) => live(doc.categories).some((c) => c.id === HEALTH && !c.archived)
export const lacksHealth = (doc: Doc, lines: { categoryId: string }[]) => usable(doc) && !lines.some((l) => inHealth(doc, l.categoryId))

/** Vrai si un budget en FCFA existe et que la Santé n'y a encore jamais été proposée. */
export const awaitsHealth = (doc: Doc) => !doc.settings.healthStart && live(doc.budgets).some((b) => b.currency === 'XOF')

/**
 * Ajoute la Santé aux budgets FCFA du mois en cours et des mois suivants qui ne la prévoient pas.
 * Un montant déjà saisi, même différent ou nul, n'est jamais touché, et les mois passés restent figés.
 */
export function addHealth(doc: Doc, clock: Clock): { doc: Doc; added: number } {
  if (!awaitsHealth(doc)) return { doc, added: 0 }
  const now = monthOf(clock.today), all = live(doc.budgets).filter((b) => b.currency === 'XOF')
  const add = (d: Doc, month: string, model: Budget, existing?: Budget) => save(d, 'budgets', reviseBudget(existing, month, 'XOF', model.income.revised,
    [...model.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised })), { categoryId: HEALTH, amount: HEALTH_START }]), clock)
  let next = doc, added = 0
  for (const b of all) if (b.month >= now && !(b.currency === 'XOF' && closureOf(doc, b.month)) && lacksHealth(doc, b.lines)) { next = add(next, b.month, b, b); added++ }
  // Le mois en cours suit encore le dernier budget : il reçoit le sien, Santé comprise.
  const last = all.filter((b) => b.month < now).sort((a, b) => b.month.localeCompare(a.month))[0]
  if (last && !findBudget(doc, now, 'XOF') && lacksHealth(doc, last.lines)) { next = add(next, now, last); added++ }
  return { doc: setSettings(next, { healthStart: true }), added }
}

/** Reporte sur les mois suivants déjà préparés les seuls montants qui viennent de changer. */
export function carryForward(doc: Doc, from: Budget, before: { income: number; lines: { categoryId: string; amount: number }[] }, clock: Clock): Doc {
  const old = new Map(before.lines.map((l) => [l.categoryId, l.amount])), now = new Map(from.lines.map((l) => [l.categoryId, l.revised]))
  const changed = [...new Set([...old.keys(), ...now.keys()])].filter((id) => (old.get(id) ?? 0) !== (now.get(id) ?? 0))
  if (!changed.length && before.income === from.income.revised) return doc
  return laterBudgets(doc, from).reduce((d, b) => {
    const lines = new Map(b.lines.map((l) => [l.categoryId, l.revised]))
    for (const id of changed) if (now.get(id)) lines.set(id, now.get(id)!); else lines.delete(id)
    return save(d, 'budgets', reviseBudget(b, b.month, b.currency, before.income === from.income.revised ? b.income.revised : from.income.revised, [...lines].map(([categoryId, amount]) => ({ categoryId, amount }))), clock)
  }, doc)
}
export const laterBudgets = (doc: Doc, b: { month: string; currency: string }) => live(doc.budgets).filter((x) => x.currency === b.currency && x.month > b.month)

/**
 * Budget réel commencé depuis la découverte : noms, catégories, réglages et montants prévus que l'utilisateur a changés.
 * Les comptes, revenus et opérations de l'exemple sont fictifs et ne sont jamais repris.
 */
export function fromDemo(demo: Doc, example: Doc, clock: Clock): Doc {
  const { coach: _coach, healthStart: _start, ...settings } = demo.settings
  let doc: Doc = { ...emptyDoc(), categories: demo.categories, settings, members: live(demo.members) }
  for (const b of live(demo.budgets)) {
    const model = live(example.budgets).filter((x) => x.currency === b.currency && x.month <= b.month).at(-1), was = new Map(model?.lines.map((l) => [l.categoryId, l.revised]))
    const mine = b.lines.filter((l) => l.revised > 0 && was.get(l.categoryId) !== l.revised).map((l) => ({ categoryId: l.categoryId, amount: l.revised }))
    if (mine.length) doc = save(doc, 'budgets', reviseBudget(undefined, b.month, b.currency, 0, mine), clock)
  }
  return doc
}
