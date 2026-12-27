/**
 * Liste collée (« Loyer 100 000, courant 40 000… ») : chaque montant est rapproché de son poste ou de son salaire,
 * avec le montant déjà enregistré en regard. Rien n'est écrit sans validation, et un poste absent de la liste ne bouge pas.
 */
import { parseAmount, sum, type Currency } from './money'
import { monthOf, type ISODate, type Month } from './dates'
import { findBudget, proposeBudget, reviseBudget } from './budget'
import { norm, train } from './classify'
import { InvalidError, save, type Clock } from './commands'
import { live, SALARY } from './engine'
import { changeAmount } from './recurring'
import { carryForward } from './start'
import type { Doc, Recurring } from './types'

export interface ListRow {
  key: string; kind: 'poste' | 'salaire'; said: string; name: string; amount: number
  /** Montant déjà enregistré, ou null si le poste n'en a pas encore. */
  current: number | null
  categoryId?: string; memberId?: string
}
export interface ReadList { rows: ListRow[]; unread: string[] }

const salaryOf = (doc: Doc, memberId: string, currency: Currency): Recurring | undefined =>
  live(doc.recurring).find((r) => r.kind === 'revenu' && r.categoryId === SALARY && r.memberId === memberId && r.currency === currency && !r.archived)
const plan = (doc: Doc, month: Month, currency: Currency) => {
  const own = findBudget(doc, month, currency)
  return own ? { income: own.income.revised, lines: own.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised })) } : proposeBudget(doc, month, currency, false)
}

export function readList(doc: Doc, text: string, month: Month, currency: Currency): ReadList {
  const rows = new Map<string, ListRow>(), unread: string[] = [], model = train(doc), lines = plan(doc, month, currency).lines
  // Un numéro de liste (« 2. ») n'est pas un montant.
  const clean = text.replace(/^\s*\d{1,2}[.)]\s+/gm, '')
  for (const m of clean.matchAll(/(\p{L}[\p{L}'’ ()/-]*?)\s*[:=]?\s*(\d[\d \u00a0\u202f.,]*)\s*(?:f\s?cfa\b|cfa\b|xof\b|cad\b|\$)?/giu)) {
    const said = m[1]!.replace(/^(?:f\s?cfa|cfa|xof|cad|et|puis)\s+/i, '').replace(/\s+(?:environ|de|à|est|fixe)$/i, '').trim(), t = norm(said)
    const amount = parseAmount(m[2]!.replace(/[\s.,]+$/, ''), currency)
    if (!said || !amount || amount <= 0) { unread.push(m[0].trim()); continue }
    if (/\b(salaire|paie|paye)\b/.test(t)) {
      const people = live(doc.members).filter((x) => !x.common)
      const id = /\b(monsieur|mr|mari|epoux)\b/.test(t) ? 'mem-1' : /\b(madame|mme|femme|epouse)\b/.test(t) ? 'mem-2' : ''
      const who = people.find((x) => x.id === id) ?? people.find((x) => norm(x.name).split(' ').some((w) => w.length > 2 && t.split(' ').includes(w)) && people.filter((y) => norm(y.name).split(' ').some((w) => w.length > 2 && t.split(' ').includes(w))).length === 1)
      if (!who) { unread.push(m[0].trim()); continue }
      rows.set('s-' + who.id, { key: 's-' + who.id, kind: 'salaire', said, name: 'Salaire ' + who.name, amount, current: salaryOf(doc, who.id, currency)?.amount ?? null, memberId: who.id })
      continue
    }
    const id = model.cats.find((c) => norm(c.name) === t)?.id ?? model.predict(said)?.id
    if (!id) { unread.push(m[0].trim()); continue }
    const same = rows.get('p-' + id)
    // Deux lignes pour un même poste s'additionnent.
    rows.set('p-' + id, { key: 'p-' + id, kind: 'poste', said: same ? `${same.said}, ${said}` : said, name: model.cats.find((c) => c.id === id)!.name, amount: amount + (same?.amount ?? 0),
      current: lines.find((l) => l.categoryId === id)?.amount ?? null, categoryId: id })
  }
  return { rows: [...rows.values()], unread }
}

/** Enregistre les seules lignes choisies. Un salaire déjà réglé change à partir du mois en cours ; un nouveau demande une date et un compte. */
export function applyList(doc: Doc, rows: ListRow[], x: { month: Month; currency: Currency; date: ISODate; accountId: string }, clock: Clock): Doc {
  if (!rows.length) throw new InvalidError({ _: 'Choisissez au moins une ligne.' })
  let next = doc, gap = 0
  for (const r of rows) if (r.kind === 'salaire') {
    const old = salaryOf(next, r.memberId!, x.currency)
    if (old) { gap += r.amount - old.amount; next = save(next, 'recurring', { ...old, ...changeAmount(old, r.amount, monthOf(clock.today) + '-01') }, clock); continue }
    if (!x.accountId) throw new InvalidError({ accountId: 'Choisissez le compte qui reçoit ce salaire.' })
    next = save(next, 'recurring', { kind: 'revenu', title: r.name, amount: r.amount, currency: x.currency, categoryId: SALARY, memberId: r.memberId!, accountId: x.accountId, method: 'Virement', frequency: 'mensuel', every: 1, unit: 'mois', start: x.date, nature: 'fixe', obligatory: false, skipped: [], archived: false, note: '' }, clock)
  }
  const posts = rows.filter((r) => r.kind === 'poste'), own = findBudget(next, x.month, x.currency)
  if (!posts.length && !(own && gap)) return next
  const before = plan(next, x.month, x.currency), amounts = new Map(before.lines.map((l) => [l.categoryId, l.amount]))
  for (const r of posts) amounts.set(r.categoryId!, r.amount)
  const income = own ? Math.max(0, before.income + gap) : before.income
  const kept = save(next, 'budgets', reviseBudget(own, x.month, x.currency, income, [...amounts].map(([categoryId, amount]) => ({ categoryId, amount }))), clock)
  return own ? carryForward(kept, findBudget(kept, x.month, x.currency)!, before, clock) : kept
}
export const listTotal = (rows: ListRow[]) => sum(rows.filter((r) => r.kind === 'poste').map((r) => r.amount))
