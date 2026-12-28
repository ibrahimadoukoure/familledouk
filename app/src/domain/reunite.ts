/**
 * Réunir au budget ouvert les saisies d'un autre budget du foyer : resté sur un appareil, ou venu d'une sauvegarde.
 * Rien n'est remplacé ni effacé : on ajoute seulement ce qui manque. Une saisie déjà présente est ignorée ; une saisie qui ressemble
 * à une autre est signalée et n'est ajoutée que si le foyer la choisit. Rejouer la même réunion n'ajoute donc rien.
 */
import { checkDoc } from './check'
import { InvalidError, save, type Clock } from './commands'
import { monthOf, type ISODate } from './dates'
import { live, paidAmount, SALARY } from './engine'
import { sum, type Currency } from './money'
import type { Account, Base, Category, CollectionName, Doc, Draft, Entry, Payment, RecordOf, Transfer } from './types'

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
/** Virements recalculés par l'application elle-même : épargne automatique et clôture d'un mois. */
const automatic = (t: Transfer) => t.id.startsWith('ep-') || t.id.startsWith('cloture-')

export interface Candidate {
  id: string; what: 'entries' | 'transfers'; kind: 'depense' | 'revenu' | 'virement'
  name: string; date: ISODate; amount: number; currency: Currency
  /** Raison de penser qu'elle est déjà comptée. Elle n'est alors pas choisie d'office. */
  twin?: string
}
/** Compte de l'autre budget et celui qui le remplace ici. `to` vide : le compte est créé avec son solde de départ. */
export interface AccountLink { account: Account; to: string; options: Account[] }
export interface Reunion {
  candidates: Candidate[]; accounts: AccountLink[]
  /** Saisies déjà présentes, identiques. */
  known: number
  /** Le budget ouvert n'a encore aucune prévision : celles de l'autre peuvent être reprises. */
  plans: boolean
}

/** Paiements de l'autre fiche que celle d'ici ne connaît pas. */
const missing = (mine: Entry, theirs: Entry): Payment[] => theirs.payments.filter((p) => !mine.payments.some((q) => q.id === p.id))

function twinOf(doc: Doc, e: Entry, other: Doc): string | undefined {
  const title = fold(e.title), list = live(doc.entries).filter((x) => x.kind === e.kind && x.currency === e.currency && x.id !== e.id)
  if (e.recurringId && list.some((x) => x.recurringId === recurringFor(doc, other, e) && x.occurrence === e.occurrence)) return 'Cette échéance est déjà enregistrée'
  if (e.kind === 'revenu' && e.categoryId === SALARY && list.some((x) => x.categoryId === SALARY && x.memberId === e.memberId && monthOf(x.date) === monthOf(e.date))) return 'Un salaire est déjà reçu ce mois-ci'
  if (list.some((x) => x.amount === e.amount && x.date === e.date && (x.categoryId === e.categoryId || fold(x.title) === title))) return 'Une saisie semblable existe déjà'
  // Total d'un poste saisi depuis « Mon mois » : s'il est déjà payé d'autant ici, l'ajouter le compterait deux fois.
  const name = fold(other.categories.find((c) => c.id === e.categoryId)?.name ?? ''), post = list.filter((x) => x.categoryId === e.categoryId || fold(doc.categories.find((c) => c.id === x.categoryId)?.name ?? '') === name)
  if (e.quick && title === name && sum(post.flatMap((x) => x.payments.filter((p) => monthOf(p.date) === monthOf(e.date)).map((p) => p.amount))) >= e.amount) return 'Ce poste est déjà payé ce mois-ci'
  return undefined
}
function recurringFor(doc: Doc, other: Doc, e: Entry): string | undefined {
  if (live(doc.recurring).some((r) => r.id === e.recurringId)) return e.recurringId
  const r = other.recurring.find((x) => x.id === e.recurringId)
  return r && live(doc.recurring).find((x) => x.kind === r.kind && x.currency === r.currency && x.categoryId === r.categoryId && x.memberId === r.memberId && fold(x.title) === fold(r.title))?.id
}

/** Compare les deux budgets. Ne modifie rien. */
export function compare(doc: Doc, other: Doc): Reunion {
  let known = 0
  const candidates: Candidate[] = [], used = new Set<string>()
  const here = new Map(doc.entries.map((e) => [e.id, e])), transfers = new Map(doc.transfers.map((t) => [t.id, t]))
  for (const e of live(other.entries)) {
    const mine = here.get(e.id), fresh = mine ? missing(mine, e) : e.payments
    if (here.has(e.id + '-r') || (mine && !mine.deletedAt && !fresh.length)) { known++; continue }
    const partial = mine && !mine.deletedAt
    const twin = mine?.deletedAt ? 'Supprimée dans ce budget' : partial ? undefined : twinOf(doc, e, other)
    candidates.push({ id: e.id, what: 'entries', kind: e.kind, name: e.title, date: fresh[0]?.date ?? e.date, amount: partial ? paidAmount({ ...e, payments: fresh }) : e.amount, currency: e.currency, ...(twin ? { twin } : {}) })
    for (const p of [...fresh, ...(e.refunds ?? [])]) used.add(p.accountId)
  }
  const accountName = (d: Doc, id: string) => fold(d.accounts.find((a) => a.id === id)?.name ?? '')
  for (const t of live(other.transfers)) {
    if (automatic(t)) continue
    const mine = transfers.get(t.id)
    if (mine && !mine.deletedAt) { known++; continue }
    const like = live(doc.transfers).some((x) => x.date === t.date && x.sent === t.sent && accountName(doc, x.fromId) === accountName(other, t.fromId) && accountName(doc, x.toId) === accountName(other, t.toId))
    const twin = mine ? 'Supprimé dans ce budget' : like ? 'Un virement semblable existe déjà' : undefined, from = other.accounts.find((a) => a.id === t.fromId)!
    candidates.push({ id: t.id, what: 'transfers', kind: 'virement', name: `${from.name} vers ${other.accounts.find((a) => a.id === t.toId)!.name}`, date: t.date, amount: t.sent, currency: from.currency, ...(twin ? { twin } : {}) })
    used.add(t.fromId); used.add(t.toId)
  }
  for (const x of live(other.debts)) if (!doc.debts.some((d) => d.id === x.id)) for (const p of x.payments) used.add(p.accountId)
  const accounts = other.accounts.filter((a) => used.has(a.id)).map((account): AccountLink => {
    const options = live(doc.accounts).filter((a) => a.currency === account.currency && !a.archived), same = options.filter((a) => a.type === account.type)
    const to = options.find((a) => a.id === account.id) ?? options.find((a) => fold(a.name) === fold(account.name)) ?? (same.length === 1 ? same[0] : undefined)
    return { account, to: to?.id ?? '', options }
  })
  candidates.sort((a, b) => b.date.localeCompare(a.date))
  return { candidates, accounts, known, plans: !live(doc.budgets).length && !live(doc.recurring).length && live(other.budgets).length + live(other.recurring).length > 0 }
}

export interface Choice { ids: ReadonlySet<string>; accounts: Record<string, string>; plans: boolean }
export interface Reunited { doc: Doc; added: number; refused: { name: string; why: string }[] }

/** Ajoute les saisies choisies. Une fiche que les règles refusent est nommée, jamais passée sous silence. */
export function reunite(doc: Doc, other: Doc, choice: Choice, clock: Clock): Reunited {
  let next = doc, added = 0
  const refused: Reunited['refused'] = [], accounts = new Map<string, string>(), categories = new Map<string, string>(), members = new Map<string, string>()
  const free = (name: string, taken: string[]) => { const all = new Set(taken.map(fold)); let n = name; for (let i = 2; all.has(fold(n)); i++) n = `${name} (${i})`; return n }
  const newId = (list: Base[], id: string) => (list.some((x) => x.id === id) ? crypto.randomUUID() : id)

  /** La fiche est préparée avant de lire `next` : la préparer peut elle-même créer un compte, une catégorie ou une personne. */
  const put = <K extends CollectionName>(name: K, make: () => Draft<RecordOf<K>>) => { const draft = make(); next = save(next, name, draft, clock) }
  const member = (id: string): string => {
    const seen = members.get(id)
    if (seen) return seen
    const m = other.members.find((x) => x.id === id)!, alive = live(next.members)
    let to = (alive.find((x) => x.id === id) ?? alive.find((x) => fold(x.name) === fold(m.name)) ?? (m.common ? alive.find((x) => x.common) : undefined))?.id
    if (!to) { to = newId(next.members, id); const fresh = to; put('members', () => ({ id: fresh, name: m.name, common: false })) }
    members.set(id, to)
    return to
  }
  const category = (id: string): string => {
    const seen = categories.get(id)
    if (seen) return seen
    const c = other.categories.find((x) => x.id === id)!, alive = live(next.categories).filter((x) => x.kind === c.kind)
    let to = (alive.find((x) => x.id === id) ?? alive.find((x) => fold(x.name) === fold(c.name)))?.id
    if (!to) {
      const parent = c.parentId ? category(c.parentId) : undefined, { id: _i, createdAt: _c, updatedAt: _u, deletedAt: _d, history: _h, dispute: _s, parentId: _p, ...fields } = c
      to = newId(next.categories, id)
      next = save(next, 'categories', { ...fields, id: to, ...(parent && !next.categories.find((x) => x.id === parent)?.parentId ? { parentId: parent } : {}) } as Category, clock)
    }
    categories.set(id, to)
    return to
  }
  const account = (id: string): string => {
    const seen = accounts.get(id)
    if (seen) return seen
    const a = other.accounts.find((x) => x.id === id)!, wanted = live(next.accounts).find((x) => x.id === choice.accounts[id] && x.currency === a.currency)
    let to = wanted?.id
    if (!to) {
      to = newId(next.accounts, id)
      const fresh = to
      put('accounts', () => ({ id: fresh, name: free(a.name, live(next.accounts).map((x) => x.name)), type: a.type, currency: a.currency, opening: a.opening, openingDate: a.openingDate, ownerId: member(a.ownerId), archived: false }))
      // Un compte repris l'est avec ses rapprochements : son solde reste le même.
      for (const x of live(other.adjustments).filter((k) => k.accountId === id)) put('adjustments', () => ({ id: newId(next.adjustments, x.id), accountId: fresh, date: x.date, amount: x.amount, reason: x.reason }))
    }
    accounts.set(id, to)
    return to
  }
  const attempt = (name: string, fn: () => void) => {
    const before = next, a = new Map(accounts), c = new Map(categories), m = new Map(members)
    try { fn(); added++ } catch (e) {
      if (!(e instanceof InvalidError)) throw e
      next = before
      for (const [now, old] of [[accounts, a], [categories, c], [members, m]] as const) { now.clear(); old.forEach((v, k) => now.set(k, v)) }
      refused.push({ name, why: Object.values(e.errors)[0]! })
    }
  }
  const moved = (l: Payment[]) => l.map((p) => ({ ...p, accountId: account(p.accountId) }))

  if (choice.plans) {
    for (const r of live(other.recurring)) if (!next.recurring.some((x) => x.id === r.id))
    {
      const mapped = { ...r, categoryId: category(r.categoryId), memberId: member(r.memberId), accountId: r.accountId ? account(r.accountId) : '' }
      next = { ...next, recurring: [...next.recurring, mapped] }
    }
    for (const b of live(other.budgets)) if (!next.budgets.some((x) => x.id === b.id || (x.month === b.month && x.currency === b.currency))) {
      const lines = b.lines.map((l) => ({ ...l, categoryId: category(l.categoryId) })), unused = b.unused?.map(category)
      next = { ...next, budgets: [...next.budgets, { ...b, lines, ...(unused ? { unused } : {}), ...(b.closed ? { closed: { released: b.closed.released.map(category) } } : {}) }] }
    }
  }
  for (const e of [...live(other.entries)].reverse()) {
    if (!choice.ids.has(e.id)) continue
    attempt(e.title, () => {
      const mine = next.entries.find((x) => x.id === e.id), { id: _i, createdAt: _c, updatedAt: _u, history: _h, dispute: _d, recurringId: _r, occurrence, expected, ...fields } = e
      if (mine && !mine.deletedAt) {
        const fresh = moved(missing(mine, e)), all = [...mine.payments, ...fresh]
        // Les paiements manquants complètent la fiche commune ; s'ils la dépassent, ils forment une fiche à part.
        if (paidAmount({ ...mine, payments: all }) <= mine.amount) { next = save(next, 'entries', { ...mine, payments: all }, clock); return }
        const total = paidAmount({ ...mine, payments: fresh })
        put('entries', () => ({ ...fields, id: e.id + '-r', amount: total, categoryId: category(e.categoryId), memberId: member(e.memberId), payments: fresh, refunds: [] }))
        return
      }
      const r = e.recurringId ? recurringFor(next, other, e) : undefined, taken = r && live(next.entries).some((x) => x.recurringId === r && x.occurrence === occurrence)
      put('entries', () => ({ ...fields, id: mine ? e.id + '-r' : e.id, categoryId: category(e.categoryId), memberId: member(e.memberId), payments: moved(e.payments), ...(e.refunds ? { refunds: moved(e.refunds) } : {}),
        ...(r && !taken ? { recurringId: r, occurrence: occurrence!, ...(expected === undefined ? {} : { expected }) } : {}) }))
    })
  }
  for (const t of live(other.transfers)) {
    if (!choice.ids.has(t.id) || automatic(t)) continue
    attempt('Virement du ' + t.date, () => {
      const { id: _i, createdAt: _c, updatedAt: _u, history: _h, dispute: _d, released: _r, ...fields } = t
      put('transfers', () => ({ ...fields, id: newId(next.transfers, t.id), fromId: account(t.fromId), toId: account(t.toId) }))
    })
  }
  // Les dettes et tontines suivent les autres saisies : celles que le budget ouvert ne connaît pas sont ajoutées entières.
  if (choice.plans || choice.ids.size) for (const x of live(other.debts)) if (!next.debts.some((d) => d.id === x.id)) attempt(x.name, () => {
    const { id: _i, createdAt: _c, updatedAt: _u, history: _h, dispute: _d, ...fields } = x
    put('debts', () => ({ ...fields, id: x.id, payments: x.payments.map((p) => ({ ...p, accountId: account(p.accountId) })) }))
  })
  return { doc: next === doc ? doc : checkDoc(next), added, refused }
}
