/**
 * Liste collée (« Loyer 100 000, courant 40 000… ») : chaque montant est rapproché de son poste ou de son salaire,
 * avec le montant déjà enregistré en regard. Rien n'est écrit sans validation, et un poste absent de la liste ne bouge pas.
 */
import { parseAmount, sum, type Currency } from './money'
import { monthOf, type ISODate, type Month } from './dates'
import { findBudget, proposeBudget, reviseBudget } from './budget'
import { norm, train } from './classify'
import { InvalidError, save, setSettings, type Clock } from './commands'
import { live, SALARY } from './engine'
import { lineOf, paidOn, payDay, quickReal, quickView, type QuickLine } from './quick'
import { changeAmount } from './recurring'
import { carryForward } from './start'
import type { Doc, Recurring } from './types'

export interface ListRow {
  key: string; kind: 'poste' | 'salaire' | 'charge'; said: string; name: string; amount: number
  /** Montant déjà enregistré, ou null si le poste n'en a pas encore. */
  current: number | null
  categoryId?: string; memberId?: string
  /** Charge récurrente reconnue par son intitulé : son montant change avec l'enveloppe qui la porte. */
  recurringId?: string
}
/** « payé 40 000 » : total réellement payé (ou reçu) dans le mois pour ce poste, saisies déjà faites comprises. Le recoller n'ajoute donc rien. */
export interface PaidRow { key: string; line: string; name: string; amount: number; current: number }
export interface ReadList { rows: ListRow[]; paid: PaidRow[]; unread: string[] }

const salaryOf = (doc: Doc, memberId: string, currency: Currency): Recurring | undefined =>
  live(doc.recurring).find((r) => r.kind === 'revenu' && r.categoryId === SALARY && r.memberId === memberId && r.currency === currency && !r.archived)
/** Mots utiles d'un intitulé : « École de Paul » et « ecole d’Paul » désignent la même charge. */
const words = (s: string) => norm(s).split(' ').filter((w) => w.length > 2 && !['des', 'les', 'pour', 'aux'].includes(w)).sort().join(' ')
const charges = (doc: Doc, currency: Currency) => live(doc.recurring).filter((r) => r.kind === 'depense' && r.currency === currency && !r.archived)
const plan = (doc: Doc, month: Month, currency: Currency) => {
  const own = findBudget(doc, month, currency)
  return own ? { income: own.income.revised, lines: own.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised })) } : proposeBudget(doc, month, currency, false)
}

/** Le poste, ou la personne payée, tel que le mois le suit. */
const asLine = (doc: Doc, id: string, name: string, month: Month, today: ISODate): QuickLine => !id.startsWith('salaire-') ? lineOf(doc, id, month, today)
  : quickView(doc, month, today).salaries.find((l) => l.id === id) ?? { id, kind: 'revenu', name: name.replace(/^Salaire /, ''), categoryId: SALARY, memberId: id.slice(8), fixed: true, planned: 0, paid: 0, left: 0 }

/** L'accent distingue « payé » de « paye », le salaire. */
const PAID = /^(?:pay|régl)ée?s?$|^reçue?s?$/i, PAID_END = /\s+(?:(?:pay|régl)ée?s?|reçue?s?)$/i

export function readList(doc: Doc, text: string, month: Month, currency: Currency): ReadList {
  const rows = new Map<string, ListRow>(), paid = new Map<string, PaidRow>(), unread: string[] = [], model = train(doc), lines = plan(doc, month, currency).lines
  const last = { line: '', name: '', end: 0 }
  const pay = (line: string, name: string, amount: number) => { const key = 'v-' + line; paid.set(key, { key, line, name, amount: amount + (paid.get(key)?.amount ?? 0), current: paidOn(doc, asLine(doc, line, name, month, month + '-01'), month) }) }
  // Un numéro de liste (« 2. ») n'est pas un montant.
  const clean = text.normalize('NFC').replace(/^\s*\d{1,2}[.)]\s+/gm, '').replace(/[ \t]*:[ \t]*(?=(?:pay|régl)é|reçu)/gi, ' ')
  for (const m of clean.matchAll(/(\p{L}[\p{L}'’ ()/-]*?)\s*[:=]?\s*(\d[\d \u00a0\u202f.,]*)\s*(mille|mil|k)?\b\s*(?:f\s?cfa\b|cfa\b|xof\b|cad\b|\$)?/giu)) {
    const heard = m[1]!.replace(/^(?:f\s?cfa|cfa|xof|cad|et|puis)\s+/i, '').replace(/\s+(?:environ|de|à|est|fixe)$/i, '').trim(), alone = PAID.test(heard), spent = alone || PAID_END.test(heard), said = heard.replace(PAID_END, ''), t = norm(said)
    const base = parseAmount(m[2]!.replace(/[\s.,]+$/, ''), currency), amount = base && m[3] ? base * 1000 : base
    if (!said || !amount || amount <= 0) { unread.push(m[0].trim()); continue }
    // « payé » seul se rapporte au poste qui précède, sur la même ligne et sans autre mot entre les deux.
    if (alone) { if (last.line && /^[ ,;.()-]*$/.test(clean.slice(last.end, m.index)) && !m[0].trim().includes('\n') && !clean.slice(last.end - 1, m.index).includes('\n')) pay(last.line, last.name, amount); else unread.push(m[0].trim()); last.line = ''; continue }
    last.line = ''
    /** Note le montant payé, ou retient le poste pour un « payé » qui suivrait. Rend vrai si la ligne est finie. */
    const settle = (line: string, name: string) => { if (spent) pay(line, name, amount); else Object.assign(last, { line, name, end: m.index + m[0].length }); return spent }
    if (/\b(salaire|paie|paye)\b/.test(t)) {
      const people = live(doc.members).filter((x) => !x.common)
      const id = /\b(monsieur|mr|mari|epoux)\b/.test(t) ? 'mem-1' : /\b(madame|mme|femme|epouse)\b/.test(t) ? 'mem-2' : ''
      const who = people.find((x) => x.id === id) ?? people.find((x) => norm(x.name).split(' ').some((w) => w.length > 2 && t.split(' ').includes(w)) && people.filter((y) => norm(y.name).split(' ').some((w) => w.length > 2 && t.split(' ').includes(w))).length === 1)
      if (!who) { unread.push(m[0].trim()); continue }
      if (settle('salaire-' + who.id, 'Salaire ' + who.name)) continue
      rows.set('s-' + who.id, { key: 's-' + who.id, kind: 'salaire', said, name: 'Salaire ' + who.name, amount, current: salaryOf(doc, who.id, currency)?.amount ?? null, memberId: who.id })
      continue
    }
    const named = model.cats.find((c) => norm(c.name) === t || (words(said) && words(c.name) === words(said))), bills = named ? [] : charges(doc, currency).filter((r) => words(said) && words(r.title) === words(said))
    if (bills.length === 1) { const r = bills[0]!; if (settle(r.categoryId, model.cats.find((c) => c.id === r.categoryId)?.name ?? r.title)) continue; rows.set('c-' + r.id, { key: 'c-' + r.id, kind: 'charge', said, name: r.title, amount, current: r.amount, categoryId: r.categoryId, recurringId: r.id }); continue }
    const id = named?.id ?? model.predict(said)?.id
    if (!id) { unread.push(m[0].trim()); continue }
    if (settle(id, model.cats.find((c) => c.id === id)!.name)) continue
    const same = rows.get('p-' + id)
    // Deux lignes pour un même poste s'additionnent.
    rows.set('p-' + id, { key: 'p-' + id, kind: 'poste', said: same ? `${same.said}, ${said}` : said, name: model.cats.find((c) => c.id === id)!.name, amount: amount + (same?.amount ?? 0),
      current: lines.find((l) => l.categoryId === id)?.amount ?? null, categoryId: id })
  }
  return { rows: [...rows.values()], paid: [...paid.values()], unread }
}

/** Enregistre les seules lignes choisies. Un salaire déjà réglé change à partir du mois en cours ; un nouveau demande une date et un compte. */
export function applyList(doc: Doc, rows: ListRow[], x: { month: Month; currency: Currency; date: ISODate; accountId: string; auto?: boolean }, clock: Clock): Doc {
  if (!rows.length) throw new InvalidError({ _: 'Choisissez au moins une ligne.' })
  let next = doc, gap = 0
  const since = monthOf(clock.today) + '-01', auto = x.auto ? { auto: x.date } : {}
  for (const r of rows) if (r.kind === 'salaire') {
    const old = salaryOf(next, r.memberId!, x.currency)
    if (old) { gap += r.amount - old.amount; next = save(next, 'recurring', { ...old, ...changeAmount(old, r.amount, since), ...(x.auto ? { auto: old.auto ?? clock.today } : {}) }, clock); continue }
    if (!x.accountId) throw new InvalidError({ accountId: 'Choisissez le compte qui reçoit ce salaire.' })
    next = save(next, 'recurring', { kind: 'revenu', title: r.name, amount: r.amount, currency: x.currency, categoryId: SALARY, memberId: r.memberId!, accountId: x.accountId, method: 'Virement', frequency: 'mensuel', every: 1, unit: 'mois', start: x.date, nature: 'fixe', obligatory: false, skipped: [], archived: false, note: '', ...auto }, clock)
  }
  // La réception vient d'être choisie ici : la mise à jour unique des salaires n'a plus à la décider.
  if (x.auto !== undefined && rows.some((r) => r.kind === 'salaire')) next = setSettings(next, { salaryStart: true })
  // Une charge récurrente seule dans son poste suit le nouveau montant : sinon l'ancien resterait attendu en facture.
  const steps = new Map<string, number>()
  for (const r of rows) if (r.kind === 'charge') {
    const old = next.recurring.find((k) => k.id === r.recurringId)!
    steps.set(old.categoryId, (steps.get(old.categoryId) ?? 0) + r.amount - old.amount)
    next = save(next, 'recurring', { ...old, ...changeAmount(old, r.amount, since) }, clock)
  } else if (r.kind === 'poste') {
    const [only, ...more] = charges(next, x.currency).filter((k) => k.categoryId === r.categoryId)
    if (only && !more.length && only.frequency === 'mensuel' && only.amount === r.current && only.amount !== r.amount) next = save(next, 'recurring', { ...only, ...changeAmount(only, r.amount, since) }, clock)
  }
  const posts = rows.filter((r) => r.kind === 'poste'), own = findBudget(next, x.month, x.currency)
  if (!posts.length && !(own && (gap || steps.size))) return next
  const before = { ...plan(doc, x.month, x.currency), income: plan(next, x.month, x.currency).income }, amounts = new Map(before.lines.map((l) => [l.categoryId, l.amount]))
  for (const [id, n] of steps) if (amounts.has(id)) amounts.set(id, Math.max(0, amounts.get(id)! + n))
  for (const r of posts) amounts.set(r.categoryId!, r.amount)
  const income = own ? Math.max(0, before.income + gap) : before.income
  const kept = save(next, 'budgets', reviseBudget(own, x.month, x.currency, income, [...amounts].map(([categoryId, amount]) => ({ categoryId, amount }))), clock)
  return own ? carryForward(kept, findBudget(kept, x.month, x.currency)!, before, clock) : kept
}
/** Montants payés choisis : chacun devient le total du mois de son poste, qui reste ouvert s'il n'atteint pas le prévu. */
export function applyPaid(doc: Doc, rows: PaidRow[], x: { month: Month; accountId: string }, clock: Clock): Doc {
  if (x.month > monthOf(clock.today)) throw new InvalidError({ _: 'Ce mois n’a pas commencé : rien ne peut y être payé.' })
  let next = doc
  for (const r of rows) {
    const line = asLine(next, r.line, r.name, x.month, clock.today)
    if (paidOn(next, line, x.month) === r.amount) continue
    try { next = quickReal(next, line, { month: x.month, amount: r.amount, accountId: x.accountId, date: payDay(x.month, clock.today), total: true }, clock) }
    catch (e) { throw e instanceof InvalidError ? new InvalidError({ _: `${r.name} : ${Object.values(e.errors)[0]}` }) : e }
  }
  return next
}
export const listTotal = (rows: ListRow[]) => sum(rows.filter((r) => r.kind !== 'salaire').map((r) => r.amount))
