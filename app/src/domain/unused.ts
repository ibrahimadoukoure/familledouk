/**
 * Poste prévu mais non utilisé un mois donné. La marque vit sur le budget du mois : le montant prévu reste, il n'est plus réservé,
 * et les échéances du poste ne sont plus attendues. Une dépense enregistrée malgré tout l'emporte sur la marque.
 */
import { monthOf, type ISODate, type Month } from './dates'
import type { Currency } from './money'
import type { Doc } from './types'

const cache = new WeakMap<Doc['budgets'], WeakMap<Doc['entries'], Set<string>>>()
const key = (month: Month, currency: Currency, categoryId: string) => `${month}|${currency}|${categoryId}`

/** Clés des postes réellement inutilisés, sous-catégories sans enveloppe propre comprises. */
function unusedKeys(doc: Doc): Set<string> {
  const known = cache.get(doc.budgets)?.get(doc.entries)
  if (known) return known
  const out = new Set<string>()
  for (const b of doc.budgets) if (!b.deletedAt) for (const id of b.unused ?? []) {
    const own = new Set(b.lines.map((l) => l.categoryId)), ids = [id, ...doc.categories.filter((c) => c.parentId === id && !own.has(c.id)).map((c) => c.id)]
    if (doc.entries.some((e) => !e.deletedAt && e.kind === 'depense' && e.currency === b.currency && ids.includes(e.categoryId) && e.payments.some((p) => (e.budgetMonth || monthOf(p.date)) === b.month))) continue
    for (const x of ids) out.add(key(b.month, b.currency, x))
  }
  if (!cache.has(doc.budgets)) cache.set(doc.budgets, new WeakMap())
  cache.get(doc.budgets)!.set(doc.entries, out)
  return out
}
export const isUnused = (doc: Doc, categoryId: string, currency: Currency, date: ISODate): boolean =>
  doc.budgets.some((b) => b.unused?.length) && unusedKeys(doc).has(key(monthOf(date), currency, categoryId))
