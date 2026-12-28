/** Patrimoine net : tout ce que le foyer possède et tout ce qu'on lui doit, moins ce qu'il doit. */
import type { ISODate } from './dates'
import { worth } from './debts'
import { balance, consolidate, live, type Consolidated } from './engine'
import type { Doc } from './types'

export interface NetWorth { held: Consolidated; claims: Consolidated; owed: Consolidated; net: Consolidated }
export function netWorth(doc: Doc, today: ISODate): NetWorth {
  const accounts = live(doc.accounts).map((a) => ({ amount: balance(doc, a, today), currency: a.currency, date: today }))
  // Le signe décide : une tontine dont le pot est reçu devient ce que le foyer doit encore au groupe. Terminée, elle ne compte plus.
  const parts = live(doc.debts).filter((x) => x.kind !== 'tontine' || !x.archived).map((x) => ({ amount: worth(x), currency: x.currency, date: today }))
  const claims = parts.filter((p) => p.amount > 0), owed = parts.filter((p) => p.amount < 0)
  const cons = (l: typeof parts) => consolidate(doc, l, today)
  return { held: cons(accounts), claims: cons(claims), owed: cons(owed.map((p) => ({ ...p, amount: -p.amount }))), net: cons([...accounts, ...parts]) }
}
