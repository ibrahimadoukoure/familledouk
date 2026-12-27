/**
 * « Mon mois » : ce qui reste à recevoir et à régler, et la saisie d'un geste.
 * Fonctions pures. Une saisie règle d'abord les factures ouvertes du poste, puis ses échéances prévues ;
 * seul le surplus crée une nouvelle dépense. Rien n'est donc compté deux fois.
 */
import { CURRENCIES, sum, type Currency } from './money'
import { lastDay, monthOf, type ISODate, type Month } from './dates'
import { LIQUID } from './defaults'
import { budgetView, findBudget, reviseBudget } from './budget'
import { InvalidError, remove, save, type Clock } from './commands'
import { dues, reserve, type Due } from './commitments'
import { dueOf, flows, live, remaining, SALARY } from './engine'
import { entryFrom, pending, plannedSum } from './recurring'
import type { Account, Budget, Doc, Entry, Payment } from './types'

export interface QuickLine {
  id: string; kind: 'depense' | 'revenu'; name: string; categoryId: string; memberId?: string
  fixed: boolean; planned: number; paid: number; left: number
  /** Factures et échéances de ce poste encore à régler. */
  due?: number
}
export interface QuickView {
  currency: Currency
  received: number; spent: number; transfers: number; balance: number
  /** Revenus retenus pour la prévision : le plus élevé entre ceux du budget et la somme des encaissés et des revenus réguliers encore attendus. */
  income: number
  /** Revenus − dépenses payées − enveloppes encore ouvertes − charges dues qu'elles ne couvrent pas + virements nets. Null sans budget : aucune prévision n'est inventée. */
  forecast: number | null
  /** « repris » : enveloppes du dernier budget, tant que le mois n'a pas le sien. */
  budget: 'propre' | 'repris' | null
  /** Charges dues que les enveloppes ne couvrent pas : déjà retirées de la prévision. */
  reserved: number
  /** Montant de plus à retirer si une enveloppe prévoyait autre chose que ses factures ouvertes. */
  doubt: number
  uncovered: Due[]
  planned: number
  salaries: QuickLine[]; lines: QuickLine[]
  outside: { categoryId: string; actual: number }[]
  unplanned: { id: string; title: string; categoryId: string; amount: number }[]
  accounts: Account[]
  /** Mouvements du mois dans l'autre devise : ils ne sont pas dans les montants ci-dessus. */
  others: { currency: Currency; received: number; spent: number; planned: number }[]
}

const model = (doc: Doc, month: Month, currency: Currency): [Budget | undefined, boolean] => {
  const own = findBudget(doc, month, currency)
  if (own) return [own, true]
  return [live(doc.budgets).filter((b) => b.currency === currency && b.month < month).sort((a, b) => b.month.localeCompare(a.month))[0], false]
}
/** Aujourd'hui pour le mois en cours, dernier jour pour un mois passé. */
export const payDay = (month: Month, today: ISODate): ISODate => (month === monthOf(today) ? today : lastDay(month))

export function quickView(doc: Doc, month: Month, today: ISODate): QuickView {
  const currency = doc.settings.displayCurrency
  const cat = new Map(doc.categories.map((c) => [c.id, c]))
  const [budget, own] = model(doc, month, currency)
  const view = budgetView(doc, { ...(budget ?? { lines: [] as Budget['lines'] }), month, currency } as Budget)
  const all = flows(doc).filter((f) => f.currency === currency && monthOf(f.date) === month)
  const total = (kind: string) => sum(all.filter((f) => f.kind === kind).map((f) => f.amount))
  const received = total('revenu'), spent = total('depense')
  const liquid = new Set(doc.accounts.filter((a) => a.currency === currency && LIQUID.includes(a.type)).map((a) => a.id))
  const transfers = sum(live(doc.transfers).filter((t) => monthOf(t.date) === month)
    .map((t) => (liquid.has(t.toId) ? t.received : 0) - (liquid.has(t.fromId) ? t.sent : 0)))
  const owed = reserve(doc, dues(doc, month, today, currency), view.rows, month)
  const lines = view.rows.filter((r) => r.revised > 0 || r.actual > 0).map((r): QuickLine => {
    const c = cat.get(r.categoryId)!
    return { id: c.id, kind: 'depense', name: c.name, categoryId: c.id, fixed: c.nature === 'fixe', planned: r.revised, paid: r.actual, left: r.revised - r.actual, due: owed.byLine.get(c.id) ?? 0 }
  })
  // Une ligne par personne : plusieurs paies dans le mois s'additionnent.
  const salaries = live(doc.members).flatMap((m): QuickLine[] => {
    const planned = sum(live(doc.recurring).filter((r) => r.kind === 'revenu' && r.categoryId === SALARY && r.currency === currency && r.memberId === m.id && !r.archived)
      .map((r) => plannedSum(r, month + '-01', lastDay(month))))
    const paid = sum(all.filter((f) => f.kind === 'revenu' && f.categoryId === SALARY && f.memberId === m.id).map((f) => f.amount))
    return planned || paid ? [{ id: 'salaire-' + m.id, kind: 'revenu', name: m.name, categoryId: SALARY, memberId: m.id, fixed: true, planned, paid, left: planned - paid }] : []
  })
  const entries = new Map(doc.entries.map((e) => [e.id, e])), extra = new Map<string, number>()
  for (const f of all) if (f.kind === 'depense' && entries.get(f.ref)?.unplanned) extra.set(f.ref, (extra.get(f.ref) ?? 0) + f.amount)
  const others = CURRENCIES.filter((c) => c !== currency).flatMap((c) => {
    const l = flows(doc).filter((f) => f.currency === c && monthOf(f.date) === month), of = (kind: string) => sum(l.filter((f) => f.kind === kind).map((f) => f.amount))
    const x = { currency: c, received: of('revenu'), spent: of('depense'), planned: sum(findBudget(doc, month, c)?.lines.map((k) => k.revised) ?? []) }
    return l.length || x.planned ? [x] : []
  })
  // Salaires et revenus réguliers encore attendus : ils reviennent chaque mois, même si le budget ne les a pas repris.
  const awaited = month < monthOf(today) ? 0 : sum([
    ...pending(doc, month + '-01', lastDay(month)).filter((o) => o.recurring.kind === 'revenu' && o.recurring.currency === currency).map((o) => o.amount),
    ...live(doc.entries).filter((e) => e.kind === 'revenu' && e.currency === currency && monthOf(dueOf(e)) === month).map(remaining)])
  const income = Math.max(budget?.income.revised ?? 0, received + awaited)
  // Salaire destiné à l'épargne et pas encore reçu : il ne financera pas les dépenses.
  const rule = doc.settings.autoSave
  const toSave = currency === 'XOF' && rule && month >= monthOf(today) ? sum(salaries.filter((s) => s.memberId === rule.memberId).map((s) => Math.max(0, s.left))) : 0
  // Mois clôturé : les restes mis dans la Cagnotte ne sont plus réservés.
  const released = new Set(currency === 'XOF' ? doc.transfers.find((t) => t.id === 'cloture-' + month && !t.deletedAt)?.released : [])
  return {
    currency, received, spent, transfers, balance: received - spent + transfers, income,
    forecast: budget ? income - spent - sum(lines.map((l) => (released.has(l.categoryId) ? l.due ?? 0 : Math.max(0, l.left)))) - owed.extra + transfers - toSave : null,
    reserved: owed.extra, doubt: owed.doubt, uncovered: owed.outside,
    budget: budget ? (own ? 'propre' : 'repris') : null, planned: view.revised, salaries, lines, outside: view.outside,
    unplanned: [...extra].map(([id, amount]) => ({ id, amount, title: entries.get(id)!.title, categoryId: entries.get(id)!.categoryId })),
    accounts: live(doc.accounts).filter((a) => !a.archived && liquid.has(a.id) && a.openingDate <= payDay(month, today)),
    others,
  }
}

/** Le poste suivi couvre-t-il cette opération ? Une sous-catégorie sans enveloppe propre suit sa catégorie mère. */
function covers(doc: Doc, month: Month, currency: Currency, line: QuickLine) {
  const own = new Set(model(doc, month, currency)[0]?.lines.map((l) => l.categoryId))
  return (x: { kind: string; categoryId: string; memberId: string; currency: Currency }) => {
    if (x.kind !== line.kind || x.currency !== currency) return false
    if (line.kind === 'revenu') return x.categoryId === line.categoryId && x.memberId === line.memberId
    return x.categoryId === line.categoryId || (!own.has(x.categoryId) && doc.categories.find((c) => c.id === x.categoryId)?.parentId === line.categoryId)
  }
}

export interface QuickPay { month: Month; amount: number; accountId: string; date: ISODate
  /** Précision saisie (« doliprane ») : intitulé d'une nouvelle dépense, ou note d'une facture déjà connue. */
  detail?: string }
/** Le mois reprend les enveloppes du dernier budget dès la première saisie, comme annoncé à l'écran. */
function adoptBudget(doc: Doc, month: Month, currency: Currency, clock: Clock): Doc {
  const [budget, own] = model(doc, month, currency)
  if (!budget || own || month < monthOf(clock.today)) return doc
  return save(doc, 'budgets', reviseBudget(undefined, month, currency, budget.income.revised, budget.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised }))), clock)
}
function paymentOf(doc: Doc, p: QuickPay, batch: string) {
  const account = live(doc.accounts).find((a) => a.id === p.accountId)
  if (!account) throw new InvalidError({ _: 'Choisissez un compte.' })
  if (!Number.isSafeInteger(p.amount) || p.amount <= 0) throw new InvalidError({ _: 'Indiquez un montant supérieur à zéro.' })
  if (monthOf(p.date) !== p.month) throw new InvalidError({ _: 'La date doit appartenir au mois affiché.' })
  const method = account.type === 'especes' ? 'Espèces' : account.type === 'mobile' ? 'Mobile Money' : 'Autre'
  return (amount: number): Payment => ({ id: crypto.randomUUID(), date: p.date, accountId: account.id, amount, accountAmount: amount, method, quick: batch })
}

export function quickPay(doc: Doc, line: QuickLine, p: QuickPay, clock: Clock): Doc {
  const currency = doc.settings.displayCurrency, batch = crypto.randomUUID(), pay = paymentOf(doc, p, batch), mine = covers(doc, p.month, currency, line)
  let next = adoptBudget(doc, p.month, currency, clock), rest = p.amount
  const current = p.month === monthOf(clock.today), end = lastDay(p.month), start = p.month + '-01'
  const said = p.detail?.trim() ?? '', detail = said.toLowerCase() === line.name.toLowerCase() ? '' : said, noted = (note: string) => (!detail || note.includes(detail) ? note : [note, detail].filter(Boolean).join(' · ').slice(0, 300))
  const bills = live(next.entries).filter((e) => mine(e) && remaining(e) > 0 && dueOf(e) <= end && (current || dueOf(e) >= start)).sort((a, b) => dueOf(a).localeCompare(dueOf(b)))
  for (const e of bills) {
    if (!rest) break
    const part = Math.min(rest, remaining(e))
    next = save(next, 'entries', { ...e, note: noted(e.note), payments: [...e.payments, pay(part)] }, clock); rest -= part
  }
  for (const o of pending(next, start, end)) {
    if (!rest) break
    if (!mine(o.recurring)) continue
    const part = Math.min(rest, o.amount)
    next = save(next, 'entries', { ...entryFrom(o), note: noted(''), quick: batch, payments: [pay(part)] }, clock); rest -= part
  }
  if (rest) {
    const common = live(doc.members).find((m) => m.common)!
    next = save(next, 'entries', { kind: line.kind, title: line.kind === 'revenu' ? 'Salaire ' + line.name : detail || line.name, amount: rest, currency, categoryId: line.categoryId, memberId: line.memberId ?? common.id,
      date: p.date, nature: line.fixed ? 'fixe' : 'variable', obligatory: line.kind === 'depense' && !!doc.categories.find((c) => c.id === line.categoryId)?.obligatory, unplanned: false, note: '', quick: batch, payments: [pay(rest)] }, clock)
  }
  return next
}

/** Dépense non prévue : toujours une nouvelle fiche, avec son motif. */
export function quickExtra(doc: Doc, x: QuickPay & { categoryId: string; reason: string }, clock: Clock): Doc {
  if (!x.reason.trim()) throw new InvalidError({ _: 'Précisez le motif.' })
  const currency = doc.settings.displayCurrency, batch = crypto.randomUUID(), pay = paymentOf(doc, x, batch)
  const c = doc.categories.find((k) => k.id === x.categoryId)
  return save(adoptBudget(doc, x.month, currency, clock), 'entries', { kind: 'depense', title: x.reason.trim(), amount: x.amount, currency, categoryId: x.categoryId, memberId: live(doc.members).find((m) => m.common)!.id,
    date: x.date, nature: c?.nature ?? 'variable', obligatory: false, unplanned: true, note: '', quick: batch, payments: [pay(x.amount)] }, clock)
}

/** Dernière saisie rapide du poste sur le mois, ou null si le poste a été réglé autrement. */
export function lastQuick(doc: Doc, line: QuickLine, month: Month): { amount: number; batch: (e: Entry, p: Payment) => boolean } | null {
  const mine = covers(doc, month, doc.settings.displayCurrency, line)
  const found = live(doc.entries).filter(mine).flatMap((e) => e.payments.filter((p) => p.quick && monthOf(p.date) === month).map((p) => ({ e, p })))
    .sort((a, b) => a.e.updatedAt.localeCompare(b.e.updatedAt)).at(-1)
  if (!found) return null
  const batch = (e: Entry, p: Payment) => mine(e) && (typeof found.p.quick === 'string' ? p.quick === found.p.quick : p.id === found.p.id)
  return { batch, amount: sum(live(doc.entries).flatMap((e) => e.payments.filter((p) => batch(e, p)).map((p) => p.amount))) }
}
export function quickUndo(doc: Doc, line: QuickLine, month: Month, clock: Clock): Doc {
  const last = lastQuick(doc, line, month)
  if (!last) throw new InvalidError({ _: 'Aucune saisie rapide à annuler.' })
  let next = doc
  for (const e of live(doc.entries)) {
    const kept = e.payments.filter((p) => !last.batch(e, p))
    if (kept.length === e.payments.length) continue
    if (e.refunds?.length) throw new InvalidError({ _: `« ${e.title} » a été remboursée. Retirez d’abord le remboursement depuis les opérations.` })
    next = !kept.length && e.quick ? remove(next, 'entries', e.id, clock) : save(next, 'entries', { ...e, payments: kept }, clock)
  }
  return next
}
