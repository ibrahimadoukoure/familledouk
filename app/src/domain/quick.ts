/**
 * « Mon mois » : ce qui reste à recevoir et à régler, et la saisie d'un geste.
 * Fonctions pures. Une saisie règle d'abord les factures ouvertes du poste, puis ses échéances prévues ;
 * seul le surplus crée une nouvelle dépense. Rien n'est donc compté deux fois.
 */
import { CURRENCIES, sum, type Currency } from './money'
import { lastDay, monthOf, type ISODate, type Month } from './dates'
import { LIQUID } from './defaults'
import { budgetView, closureOf, findBudget, reviseBudget } from './budget'
import { InvalidError, remove, save, type Clock } from './commands'
import { dues, reserve, type Due } from './commitments'
import { debtMonth } from './debts'
import { budgetMonthOf, dueOf, flows, live, remaining, SALARY } from './engine'
import { entryFrom, pending, plannedSum } from './recurring'
import { isUnused } from './unused'
import type { Account, Budget, Doc, Entry, Payment } from './types'

export interface QuickLine {
  id: string; kind: 'depense' | 'revenu'; name: string; categoryId: string; memberId?: string
  fixed: boolean; planned: number; paid: number; left: number
  /** Factures et échéances de ce poste encore à régler. */
  due?: number
  /** Déclaré terminé avec un montant réel plus faible que prévu : le reste n'est plus réservé. */
  settled?: true
  /** Coché « Non utilisée » : rien n'a été dépensé et rien n'est plus attendu ce mois-ci. */
  unused?: true
}
/** Ce que le poste réserve encore sur le mois. */
export const openLeft = (l: QuickLine) => (l.settled ? 0 : Math.max(0, l.left))
export const isDone = (l: QuickLine) => l.planned > 0 && (l.left <= 0 || !!l.settled)
export interface QuickView {
  month: Month
  currency: Currency
  /** `transfers` : ce que les virements ont ajouté aux comptes courants du mois. `balance` : revenus − dépenses ; un virement interne n'y compte pas. */
  received: number; spent: number; transfers: number; balance: number
  /** Effet des dettes, prêts et tontines sur l'argent du mois. Zéro sans eux. */
  debts: number
  /** Revenus retenus pour la prévision : le plus élevé entre ceux du budget et la somme des encaissés et des revenus réguliers encore attendus. */
  income: number
  /** Revenus encore attendus ce mois-ci : jamais disponibles tant qu'ils ne sont pas reçus. */
  awaited: number
  /** Revenus − dépenses payées − enveloppes encore ouvertes − charges dues qu'elles ne couvrent pas − ce qui est déjà parti à l'épargne. Null sans budget : aucune prévision n'est inventée. */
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
  /** Postes dont le reste a été libéré par la clôture. */
  closed: string[]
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
  const all = flows(doc).filter((f) => f.currency === currency && f.month === month)
  const total = (kind: string) => sum(all.filter((f) => f.kind === kind).map((f) => f.amount))
  const received = total('revenu'), spent = total('depense')
  const liquid = new Set(doc.accounts.filter((a) => a.currency === currency && LIQUID.includes(a.type)).map((a) => a.id))
  const transfers = sum(live(doc.transfers).filter((t) => monthOf(t.date) === month)
    .map((t) => (liquid.has(t.toId) ? t.received : 0) - (liquid.has(t.fromId) ? t.sent : 0)))
  const debts = debtMonth(doc, month, today, currency)
  const owed = reserve(doc, dues(doc, month, today, currency), view.rows, month)
  const budgeted = new Set(view.rows.map((r) => r.categoryId)), ended = new Set<string>()
  for (const e of live(doc.entries)) if (e.currency === currency && e.payments.some((p) => p.final && budgetMonthOf(e, p) === month)) {
    const parent = cat.get(e.categoryId)?.parentId
    ended.add(e.kind === 'revenu' ? 'salaire-' + e.memberId : !budgeted.has(e.categoryId) && parent ? parent : e.categoryId)
  }
  /** Une autre facture encore due empêche de tenir le poste pour terminé. */
  const settled = (id: string, left: number, due = 0) => (ended.has(id) && left > 0 && !due ? { settled: true as const } : {})
  const idle = (id: string, planned: number, paid: number) => (own && planned > 0 && !paid && !owed.byLine.get(id) && isUnused(doc, id, currency, month + '-01') ? { settled: true as const, unused: true as const } : {})
  const lines = view.rows.filter((r) => r.revised > 0 || r.actual > 0).map((r): QuickLine => {
    const c = cat.get(r.categoryId)!
    return { id: c.id, kind: 'depense', name: c.name, categoryId: c.id, fixed: c.nature === 'fixe', planned: r.revised, paid: r.actual, left: r.revised - r.actual, due: owed.byLine.get(c.id) ?? 0, ...settled(c.id, r.revised - r.actual, owed.byLine.get(c.id)), ...idle(c.id, r.revised, r.actual) }
  })
  // Une ligne par personne : plusieurs paies dans le mois s'additionnent.
  const salaries = live(doc.members).flatMap((m): QuickLine[] => {
    const planned = sum(live(doc.recurring).filter((r) => r.kind === 'revenu' && r.categoryId === SALARY && r.currency === currency && r.memberId === m.id && !r.archived)
      .map((r) => plannedSum(r, month + '-01', lastDay(month))))
    const paid = sum(all.filter((f) => f.kind === 'revenu' && f.categoryId === SALARY && f.memberId === m.id).map((f) => f.amount))
    return planned || paid ? [{ id: 'salaire-' + m.id, kind: 'revenu', name: m.name, categoryId: SALARY, memberId: m.id, fixed: true, planned, paid, left: planned - paid, ...settled('salaire-' + m.id, planned - paid) }] : []
  })
  const entries = new Map(doc.entries.map((e) => [e.id, e])), extra = new Map<string, number>()
  for (const f of all) if (f.kind === 'depense' && entries.get(f.ref)?.unplanned) extra.set(f.ref, (extra.get(f.ref) ?? 0) + f.amount)
  const others = CURRENCIES.filter((c) => c !== currency).flatMap((c) => {
    const l = flows(doc).filter((f) => f.currency === c && f.month === month), of = (kind: string) => sum(l.filter((f) => f.kind === kind).map((f) => f.amount))
    const x = { currency: c, received: of('revenu'), spent: of('depense'), planned: sum(findBudget(doc, month, c)?.lines.map((k) => k.revised) ?? []) }
    return l.length || x.planned ? [x] : []
  })
  // Salaires et revenus réguliers encore attendus : ils reviennent chaque mois, même si le budget ne les a pas repris.
  const awaited = month < monthOf(today) ? 0 : sum([
    ...pending(doc, month + '-01', lastDay(month)).filter((o) => o.recurring.kind === 'revenu' && o.recurring.currency === currency).map((o) => o.amount),
    ...live(doc.entries).filter((e) => e.kind === 'revenu' && e.currency === currency && monthOf(dueOf(e)) === month).map(remaining)])
  const income = Math.max(budget?.income.revised ?? 0, received + awaited)
  // Mois clôturé : les restes mis dans la Cagnotte ne sont plus réservés.
  const released = new Set(currency === 'XOF' ? closureOf(doc, month)?.released : [])
  return {
    month, currency, received, spent, transfers, debts, balance: received - spent, income, awaited,
    forecast: budget ? income - spent - sum(lines.map((l) => (released.has(l.categoryId) ? l.due ?? 0 : openLeft(l)))) - owed.extra + transfers + debts : null,
    reserved: owed.extra, doubt: owed.doubt, uncovered: owed.outside,
    budget: budget ? (own ? 'propre' : 'repris') : null, planned: view.revised, salaries, lines, outside: view.outside,
    unplanned: [...extra].map(([id, amount]) => ({ id, amount, title: entries.get(id)!.title, categoryId: entries.get(id)!.categoryId })),
    accounts: live(doc.accounts).filter((a) => !a.archived && liquid.has(a.id) && a.openingDate <= payDay(month, today)),
    closed: [...released], others,
  }
}

/**
 * Tout ce que le mois n'avait pas prévu : dépassements d'enveloppe, dépenses sans enveloppe et dépenses non prévues.
 * Une dépense non prévue qui fait déborder son enveloppe n'est comptée qu'une fois, comme non prévue.
 */
export function beyondPlan(doc: Doc, v: QuickView) {
  const flagged = new Map<string, number>(), known = new Set(v.lines.map((l) => l.categoryId))
  for (const u of v.unplanned) {
    const parent = doc.categories.find((c) => c.id === u.categoryId)?.parentId, id = !known.has(u.categoryId) && parent && known.has(parent) ? parent : u.categoryId
    flagged.set(id, (flagged.get(id) ?? 0) + u.amount)
  }
  const over = v.budget ? [...v.lines.map((l) => ({ id: l.categoryId, n: -l.left })), ...v.outside.map((o) => ({ id: o.categoryId, n: o.actual }))]
    .map(({ id, n }) => ({ categoryId: id, amount: n - Math.max(0, flagged.get(id) ?? 0) })).filter((x) => x.amount > 0) : []
  const extra = sum(v.unplanned.map((u) => u.amount)), excess = sum(over.map((o) => o.amount))
  return { over, excess, extra, total: excess + extra }
}

/**
 * Bilan du mois face au budget total. Chaque dépense payée est comptée une seule fois, prévue ou non :
 * budget − dépenses prévues − dépenses en plus = reste, ou dépassement s'il est négatif.
 */
export function monthBalance(doc: Doc, v: QuickView) {
  const extra = beyondPlan(doc, v).total, released = new Set(v.closed)
  // Ce que le reste doit encore couvrir : factures dues et charges fixes jamais payées.
  // `reserved` porte déjà la part des factures qui dépasse leur enveloppe.
  const awaited = v.reserved + sum(v.lines.map((l) => { const open = Math.max(0, l.left); return l.fixed && !l.paid && !l.settled && !released.has(l.categoryId) ? open : Math.min(l.due ?? 0, open) }))
  return { budget: v.planned, planned: v.spent - extra, extra, spent: v.spent, left: v.planned - v.spent, awaited }
}

/**
 * Ce que disent les cases cochées. Un poste coché est réglé : payé en entier, ou terminé pour moins que prévu.
 * Le prévu des cochés, le payé et le reste sont trois montants distincts : une facture plus basse crée une économie, pas une dette.
 */
export function tickRecap(v: QuickView) {
  const all = v.lines.filter((l) => l.planned > 0), off = all.filter((l) => l.unused), on = all.filter((l) => !l.unused && isDone(l)), partial = all.filter((l) => !l.unused && !isDone(l) && l.paid > 0)
  const of = (l: QuickLine[], k: 'planned' | 'paid') => sum(l.map((x) => x[k])), released = new Set(v.closed), counted = sum(all.map((l) => l.planned)), active = counted - of(off, 'planned'), ticked = of(on, 'planned')
  return { count: all.length, done: on.length, open: all.length - on.length - off.length, off: off.length, partial: partial.length,
    planned: counted, ticked, paid: of(all, 'paid'), paidTicked: of(on, 'paid'), paidPartial: of(partial, 'paid'),
    left: sum(all.map((l) => (released.has(l.categoryId) ? 0 : openLeft(l)))), percent: active > 0 ? Math.round((ticked * 100) / active) : 0,
    saved: sum(on.map((l) => Math.max(0, l.left))), over: sum(all.map((l) => Math.max(0, -l.left))), overCount: all.filter((l) => l.left < 0).length,
    /** Budget révisé moins toutes les dépenses du mois. */
    unspent: v.planned - v.spent }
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

/** Payé ou reçu dans le mois pour ce poste, même s'il n'a pas d'enveloppe et n'apparaît donc pas dans « Mon mois ». */
export function paidOn(doc: Doc, line: QuickLine, month: Month): number {
  const currency = doc.settings.displayCurrency, mine = covers(doc, month, currency, line)
  return sum(flows(doc).filter((f) => f.month === month && mine(f as Parameters<typeof mine>[0])).map((f) => f.amount))
}

export interface QuickPay { month: Month; amount: number; accountId: string; date: ISODate
  /** Précision saisie (« doliprane ») : intitulé d'une nouvelle dépense, ou note d'une facture déjà connue. */
  detail?: string
  /** C'est tout pour ce mois : le poste est terminé, la facture touchée est soldée à ce montant. */
  final?: boolean
  /** Marque du geste, pour l'annuler seul. Absente : créée ici. */
  batch?: string
  /** Note d'une nouvelle dépense. */
  note?: string }
/** Poste tel que le mois le suit, ou un poste sans enveloppe. */
export function lineOf(doc: Doc, id: string, month: Month, today: ISODate): QuickLine {
  const c = doc.categories.find((x) => x.id === id)!
  return quickView(doc, month, today).lines.find((l) => l.id === id) ?? { id, kind: 'depense', name: c.name, categoryId: id, fixed: c.nature === 'fixe', planned: 0, paid: 0, left: 0 }
}
/** Enveloppe qui paiera cette catégorie : la sienne, sinon celle de sa catégorie mère. */
export function envelopeOf(doc: Doc, id: string, month: Month, today: ISODate): QuickLine {
  const own = lineOf(doc, id, month, today), parent = doc.categories.find((c) => c.id === id)?.parentId
  const above = own.planned <= 0 && parent ? lineOf(doc, parent, month, today) : null
  return above && above.planned > 0 ? above : own
}
/** Charges payées en une fois : un montant réel plus faible que prévu les termine. */
const BILLS = new Set(['logement', 'electricite', 'eau', 'internet', 'menage', 'assurances', 'abonnements'].map((x) => 'cat-' + x))
export const isBill = (l: QuickLine) => l.kind === 'revenu' || !!l.due || BILLS.has(l.id)
/** Le mois reprend les enveloppes du dernier budget dès la première saisie, comme annoncé à l'écran. */
export function adoptBudget(doc: Doc, month: Month, currency: Currency, clock: Clock): Doc {
  const [budget, own] = model(doc, month, currency)
  if (!budget || own || month < monthOf(clock.today)) return doc
  return save(doc, 'budgets', reviseBudget(undefined, month, currency, budget.income.revised, budget.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised }))), clock)
}
/** Coche ou décoche « Non utilisée ». Le montant prévu ne change pas ; une facture déjà enregistrée et due doit d'abord être réglée. */
export function setUnused(doc: Doc, categoryId: string, month: Month, on: boolean, clock: Clock): Doc {
  const currency = doc.settings.displayCurrency, next = adoptBudget(doc, month, currency, clock), b = findBudget(next, month, currency)
  const line = quickView(next, month, clock.today).lines.find((l) => l.categoryId === categoryId)
  if (!b || !line || line.planned <= 0) throw new InvalidError({ _: 'Ce poste n’a pas de montant prévu ce mois-ci.' })
  if (currency === 'XOF' && closureOf(doc, month)) throw new InvalidError({ _: 'Ce mois est clôturé. Rouvrez-le pour changer ce poste.' })
  if (on && line.paid > 0) throw new InvalidError({ _: 'Une dépense est déjà enregistrée pour ce poste. Annulez-la d’abord, ou saisissez le montant réel.' })
  const rest = (b.unused ?? []).filter((id) => id !== categoryId), done = save(next, 'budgets', { ...b, unused: on ? [...rest, categoryId] : rest }, clock)
  if (on && !quickView(done, month, clock.today).lines.find((l) => l.categoryId === categoryId)?.unused) throw new InvalidError({ _: 'Une facture de ce poste attend encore un paiement. Réglez-la ou supprimez-la dans « Factures et échéances ».' })
  return done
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
  const currency = doc.settings.displayCurrency, batch = p.batch ?? crypto.randomUUID(), pay = paymentOf(doc, p, batch), mine = covers(doc, p.month, currency, line)
  let next = adoptBudget(doc, p.month, currency, clock), rest = p.amount
  // Payer un poste coché « Non utilisée » retire la marque : ses échéances redeviennent attendues avant d'être réglées.
  const plan = findBudget(next, p.month, currency), marks = plan?.unused?.filter((id) => id !== line.categoryId && doc.categories.find((c) => c.id === line.categoryId)?.parentId !== id)
  if (plan && marks && marks.length !== plan.unused!.length) next = save(next, 'budgets', { ...plan, unused: marks }, clock)
  const current = p.month === monthOf(clock.today), end = lastDay(p.month), start = p.month + '-01'
  const said = p.detail?.trim() ?? '', detail = said.toLowerCase() === line.name.toLowerCase() ? '' : said, noted = (note: string) => (!detail || note.includes(detail) ? note : [note, detail].filter(Boolean).join(' · ').slice(0, 300))
  const closing = (part: number) => (p.final && part === rest ? { final: true as const } : {})
  const bills = live(next.entries).filter((e) => mine(e) && remaining(e) > 0 && dueOf(e) <= end && (current || dueOf(e) >= start)).sort((a, b) => dueOf(a).localeCompare(dueOf(b)))
  for (const e of bills) {
    if (!rest) break
    const part = Math.min(rest, remaining(e))
    // Paiement définitif : la facture touchée en dernier est soldée à son montant réel.
    const short = p.final && part === rest && part < remaining(e)
    next = save(next, 'entries', { ...e, note: noted(e.note), ...(short ? { amount: e.amount - remaining(e) + part } : {}), payments: [...e.payments, { ...pay(part), ...(short ? { billed: e.amount } : {}), ...closing(part) }] }, clock); rest -= part
  }
  for (const o of pending(next, start, end)) {
    if (!rest) break
    if (!mine(o.recurring)) continue
    const part = Math.min(rest, o.amount)
    const short = p.final && part === rest && part < o.amount
    next = save(next, 'entries', { ...entryFrom(o), note: noted(''), quick: batch, ...(short ? { amount: part } : {}), payments: [{ ...pay(part), ...(short ? { billed: o.amount } : {}), ...closing(part) }] }, clock); rest -= part
  }
  if (rest) {
    const common = live(doc.members).find((m) => m.common)!
    next = save(next, 'entries', { kind: line.kind, title: line.kind === 'revenu' ? 'Salaire ' + line.name : detail || line.name, amount: rest, currency, categoryId: line.categoryId, memberId: line.memberId ?? common.id,
      date: p.date, nature: line.fixed ? 'fixe' : 'variable', obligatory: line.kind === 'depense' && !!doc.categories.find((c) => c.id === line.categoryId)?.obligatory, unplanned: false, note: p.note ?? '', quick: batch, payments: [{ ...pay(rest), ...closing(rest) }] }, clock)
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
export function lastQuick(doc: Doc, line: QuickLine, month: Month): { amount: number; date: ISODate; accountId: string; batch: (e: Entry, p: Payment) => boolean } | null {
  const mine = covers(doc, month, doc.settings.displayCurrency, line)
  const found = live(doc.entries).filter(mine).flatMap((e) => e.payments.filter((p) => p.quick && budgetMonthOf(e, p) === month).map((p) => ({ e, p })))
    .sort((a, b) => a.e.updatedAt.localeCompare(b.e.updatedAt)).at(-1)
  if (!found) return null
  const batch = (e: Entry, p: Payment) => mine(e) && (typeof found.p.quick === 'string' ? p.quick === found.p.quick : p.id === found.p.id)
  return { batch, date: found.p.date, accountId: found.p.accountId, amount: sum(live(doc.entries).flatMap((e) => e.payments.filter((p) => batch(e, p)).map((p) => p.amount))) }
}
export function quickUndo(doc: Doc, line: QuickLine, month: Month, clock: Clock): Doc {
  const last = lastQuick(doc, line, month)
  if (!last) throw new InvalidError({ _: 'Aucune saisie rapide à annuler.' })
  return withdraw(doc, last.batch, clock)
}
/** Annule un geste précis, quel que soit le poste. */
export function undoBatch(doc: Doc, batch: string, clock: Clock): Doc {
  if (!live(doc.entries).some((e) => e.payments.some((p) => p.quick === batch))) throw new InvalidError({ _: 'Cette saisie a déjà été annulée ou corrigée.' })
  return withdraw(doc, (_e, p) => p.quick === batch, clock)
}
function withdraw(doc: Doc, gone: (e: Entry, p: Payment) => boolean, clock: Clock): Doc {
  let next = doc
  for (const e of live(doc.entries)) {
    const kept = e.payments.filter((p) => !gone(e, p)), billed = e.payments.find((p) => gone(e, p) && p.billed)?.billed
    if (kept.length === e.payments.length) continue
    if (e.refunds?.length) throw new InvalidError({ _: `« ${e.title} » a été remboursée. Retirez d’abord le remboursement depuis les opérations.` })
    next = !kept.length && e.quick ? remove(next, 'entries', e.id, clock) : save(next, 'entries', { ...e, ...(billed ? { amount: billed } : {}), payments: kept }, clock)
  }
  return next
}

/** Rouvre un poste déclaré terminé : la facture soldée plus bas retrouve son montant. */
function reopen(doc: Doc, line: QuickLine, month: Month, clock: Clock): Doc {
  const mine = covers(doc, month, doc.settings.displayCurrency, line)
  let next = doc
  for (const e of live(doc.entries)) if (mine(e) && e.payments.some((p) => p.final && budgetMonthOf(e, p) === month)) {
    const here = (p: Payment) => !!p.final && budgetMonthOf(e, p) === month, billed = e.payments.find((p) => here(p) && p.billed)?.billed
    next = save(next, 'entries', { ...e, ...(billed ? { amount: billed } : {}), payments: e.payments.map((p) => { if (!here(p)) return p; const { final: _f, billed: _b, ...kept } = p; return kept }) }, clock)
  }
  return next
}
/** Termine un poste sans rien payer de plus : la marque va sur son dernier paiement, quelle que soit la façon dont il a été saisi. */
function finish(doc: Doc, line: QuickLine, month: Month, clock: Clock): Doc {
  const last = live(doc.entries).filter(covers(doc, month, doc.settings.displayCurrency, line)).flatMap((e) => e.payments.filter((p) => budgetMonthOf(e, p) === month).map((p) => ({ e, p })))
    .sort((a, b) => a.p.date.localeCompare(b.p.date) || a.e.updatedAt.localeCompare(b.e.updatedAt)).at(-1)
  if (!last) throw new InvalidError({ _: 'Aucun paiement à terminer pour ce poste.' })
  const { e } = last, short = remaining(e) > 0
  return save(doc, 'entries', { ...e, ...(short ? { amount: e.amount - remaining(e) } : {}), payments: e.payments.map((p) => (p.id === last.p.id ? { ...p, final: true as const, ...(short ? { billed: e.amount } : {}) } : p)) }, clock)
}

/**
 * Montant réel d'un poste, plus élevé ou plus faible que prévu.
 * « total » : le montant est tout ce que le poste a coûté ce mois-ci, saisies précédentes comprises ; elles sont corrigées au besoin.
 * « en plus » : le montant s'ajoute. `final` termine le poste, sinon il reste ouvert.
 */
export function quickReal(doc: Doc, line: QuickLine, p: QuickPay & { total: boolean }, clock: Clock): Doc {
  if (!Number.isSafeInteger(p.amount) || p.amount < 0 || (!p.amount && !(p.total && line.paid))) throw new InvalidError({ _: 'Indiquez un montant supérieur à zéro.' })
  const paidIn = (d: Doc) => { const v = quickView(d, p.month, clock.today); return [...v.lines, ...v.salaries].find((l) => l.id === line.id)?.paid ?? paidOn(d, line, p.month) }
  let next = reopen(doc, line, p.month, clock), rest = p.amount, accountId = p.accountId
  if (p.total) {
    // Baisse : les dernières saisies rapides sont retirées, puis le bon montant est enregistré à leur place, sur le même compte.
    for (let paid = paidIn(next); paid > p.amount; paid = paidIn(next)) {
      const last = lastQuick(next, line, p.month)
      if (!last) throw new InvalidError({ _: 'Une partie de ce montant a été saisie dans les opérations. Corrigez-la à cet endroit.' })
      accountId = last.accountId; next = quickUndo(next, line, p.month, clock)
    }
    rest = p.amount - paidIn(next)
  }
  if (!rest && p.final && p.amount) return finish(next, line, p.month, clock)
  return rest ? quickPay(next, line, { ...p, amount: rest, accountId }, clock) : next
}
