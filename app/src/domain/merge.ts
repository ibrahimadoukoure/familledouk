/**
 * Fusion de deux versions du budget issues d'une même base, fiche par fiche.
 * Une fiche touchée d'un seul côté garde cette modification. Touchée des deux côtés, ses champs et ses paiements sont réunis un par un.
 * Si les deux versions se contredisent sur un montant, ou si l'une est supprimée, aucune horloge ne tranche : la fiche porte
 * les deux versions jusqu'au choix du foyer (`dispute`). Pour un simple libellé, la plus récente l'emporte et l'autre reste dans l'historique.
 * Le résultat repasse par `checkDoc`.
 */
import { checkDoc } from './check'
import { usage } from './commands'
import { owedOn } from './debts'
import { movements, paidAmount, refundedAmount } from './engine'
import { showDate, showMonth } from './dates'
import { LABEL } from './money'
import { DISPUTABLE, type Disputable } from './disputes'
import { changeAmount } from './recurring'
import { lacksMineral } from './water'
import type { Base, Budget, CollectionName, Debt, Doc, Entry, HistoryItem, Payment, Rate, Recurring } from './types'

const NAMES: CollectionName[] = ['members', 'accounts', 'categories', 'recurring', 'entries', 'transfers', 'adjustments', 'budgets', 'goals', 'rates', 'debts', 'checks', 'reports']
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
/** Contenu utile : ni l'historique ni les horodatages, qui changent sans que la fiche change. */
const content = (x: Base | undefined) => { if (!x) return ''; const { history: _h, updatedAt: _u, createdAt: _c, ...r } = x; return JSON.stringify(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1))) }
const fieldsOf = (x: Base) => { const { id: _i, history: _h, updatedAt: _u, createdAt: _c, ...r } = x; return r as Record<string, unknown> }
/** Une suppression de la version 3.1 ne datait que `deletedAt`. */
const stamp = (x: Base) => (x.deletedAt && x.deletedAt > x.updatedAt ? x.deletedAt : x.updatedAt)
const setAside = (kept: Base, other: Base, now: string): Base => ({ ...kept, history: [...kept.history, { at: now, action: 'autre version écartée', before: fieldsOf(other) }] })
/** Les motifs et clôtures notés des deux côtés sont tous gardés, même quand un seul des deux budgets l'est. */
const bothLogs = (kept: Budget, other: Budget): Budget => {
  const all = <T extends { id: string; at: string }>(a: T[] = [], b: T[] = []) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))].sort((x, y) => x.at.localeCompare(y.at))
  return { ...kept, ...(kept.changes || other.changes ? { changes: all(kept.changes, other.changes) } : {}), ...(kept.log || other.log ? { log: all(kept.log, other.log) } : {}) }
}
const nameOf = (x: Base) => { const y = x as { title?: string; name?: string; reason?: string; date?: string; month?: string }; return y.title ?? y.name ?? y.reason ?? (y.month ? 'Budget de ' + showMonth(y.month).toLowerCase() : y.date ? 'Fiche du ' + showDate(y.date) : 'Fiche') }


/* ---------- Une fiche touchée des deux côtés ---------- */
const MONEY: Record<Disputable, string[]> = {
  entries: ['amount', 'currency', 'kind', 'payments', 'refunds'], transfers: ['fromId', 'toId', 'date', 'sent', 'fees', 'received'],
  adjustments: ['accountId', 'date', 'amount'], accounts: ['opening', 'openingDate', 'currency', 'type'],
  debts: ['kind', 'currency', 'amount', 'share', 'every', 'first', 'rounds', 'turn'],
}
const keys = (l: HistoryItem[]) => new Set(l.map((h) => JSON.stringify(h)))
/** Vrai si `y` contient toutes les étapes de `x`, et d'autres : `y` a été écrite à partir de `x`. */
const follows = (y: Base, x: Base, o: Base | undefined) => { const old = keys(o?.history ?? []), a = [...keys(x.history)].filter((k) => !old.has(k)), b = [...keys(y.history)].filter((k) => !old.has(k)), all = new Set(b); return b.length > a.length && a.every((k) => all.has(k)) }
const bothHistories = (x: Base, y: Base, o: Base | undefined) => { const known = keys([...(o?.history ?? []), ...y.history]); return [...y.history, ...x.history.filter((h) => !known.has(JSON.stringify(h)))].sort((a, b) => a.at.localeCompare(b.at)) }
/** Même somme, même jour, même compte : peut-être une seule dépense saisie deux fois. */
const alike = (a: Payment, b: Payment) => a.amount === b.amount && a.date === b.date && a.accountId === b.accountId

/** Réunit deux listes de paiements par identifiant. Null si les deux côtés se contredisent. */
function joinPayments(o: Payment[], x: Payment[], y: Payment[]): Payment[] | null {
  const find = (l: Payment[], id: string) => l.find((p) => p.id === id), out: Payment[] = []
  for (const id of new Set([...y, ...x].map((p) => p.id))) {
    const a = find(x, id), b = find(y, id), c = find(o, id)
    if (a && b) { if (same(a, b) || same(a, c)) out.push(b); else if (same(b, c)) out.push(a); else return null }
    else if (!c) out.push((a ?? b)!)
    else if (!same(a ?? b, c)) return null
  }
  const added = (l: Payment[], other: Payment[]) => l.filter((p) => !find(o, p.id) && !find(other, p.id))
  return added(x, y).some((p) => added(y, x).some((q) => alike(p, q))) ? null : out
}
function join(n: Disputable, o: Base | undefined, x: Base, y: Base, now: string): { kept: Base; note?: string } {
  if ((x.deletedAt && y.deletedAt) || follows(y, x, o)) return { kept: y }
  if (follows(x, y, o)) return { kept: x }
  const history = bothHistories(x, y, o), updatedAt = stamp(x) > stamp(y) ? stamp(x) : stamp(y)
  const undecided = (kept: Base, other: Base) => { const { dispute: _d, ...f } = fieldsOf(other); return { kept: { ...kept, updatedAt, history, dispute: { at: now, other: f } }, note: `« ${nameOf(kept)} » a reçu deux versions différentes sur deux appareils. Les deux sont gardées : choisissez la bonne dans « Mon mois ».` } }
  if (x.deletedAt || y.deletedAt) return x.deletedAt ? undecided(y, x) : undecided(x, y)
  const [last, first] = stamp(x) > stamp(y) ? [x, y] : [y, x], fx = fieldsOf(x), fy = fieldsOf(y), fo = o ? fieldsOf(o) : {}, out: Record<string, unknown> = { ...fy }
  let soft = false, joined = false
  for (const k of new Set([...Object.keys(fx), ...Object.keys(fy)])) {
    if (same(fx[k], fy[k]) || same(fx[k], fo[k])) continue
    if (same(fy[k], fo[k])) { if (fx[k] === undefined) delete out[k]; else out[k] = fx[k]; continue }
    if (k === 'payments' || k === 'refunds') {
      const l = joinPayments((fo[k] ?? []) as Payment[], (fx[k] ?? []) as Payment[], (fy[k] ?? []) as Payment[])
      if (!l) return undecided(last, first)
      out[k] = l; joined = true
    } else if (k === 'dispute' || MONEY[n].includes(k)) return undecided(last, first)
    else { out[k] = fieldsOf(last)[k]; if (out[k] === undefined) delete out[k]; soft = true }
  }
  const { id, createdAt } = y, kept = { ...out, id, createdAt, updatedAt, history: [...history, soft ? { at: now, action: 'autre version écartée', before: fieldsOf(first) } : { at: now, action: 'saisies réunies' }] } as Base
  if (n === 'entries') { const e = kept as Entry; if (paidAmount(e) > e.amount || refundedAmount(e) > paidAmount(e)) return undecided(last, first) }
  if (n === 'debts' && (kept as Debt).kind !== 'tontine' && owedOn(kept as Debt) < 0) return undecided(last, first)
  return { kept, ...(soft ? { note: `« ${nameOf(kept)} » a été modifié sur deux appareils. La version la plus récente est gardée, l’autre figure dans son historique.` } : joined ? { note: `« ${nameOf(kept)} » : les paiements saisis sur deux appareils sont tous gardés.` } : {}) }
}

/**
 * Une version plus ancienne de l'application, encore ouverte sur un autre appareil, réécrit une fiche sans les champs qu'elle ne connaît pas.
 * `incoming` est comparé à la dernière version connue ici : ce qui a disparu sans décision du foyer est rétabli et signalé.
 * Cette version-ci garde une liste vide quand un remboursement est retiré volontairement. Une restauration de sauvegarde n'est pas concernée.
 */
export function keepNewer(known: Doc, incoming: Doc, now: string): Merged {
  const notes: string[] = []
  const mend = <T extends Base>(list: T[], old: T[], fix: (y: T, k: T) => T | null) => {
    const before = new Map(old.map((k) => [k.id, k]))
    let touched = false
    const next = list.map((y) => {
      const k = before.get(y.id)
      if (!k || y === k || y.deletedAt || same(y, k)) return y
      const all = keys(y.history)
      if (![...keys(k.history)].every((h) => all.has(h))) return y
      const lost = k.dispute && !y.dispute && !y.history.some((h) => h.action === 'désaccord tranché' && h.at >= k.dispute!.at) ? { ...y, dispute: k.dispute } : null
      const fixed = fix(lost ?? y, k) ?? lost
      if (!fixed) return y
      touched = true
      return { ...fixed, updatedAt: now, history: [...y.history, { at: now, action: 'rétabli après une ancienne version' as const }] }
    })
    return touched ? next : list
  }
  const entries = mend(incoming.entries, known.entries, (e, k) => {
    // Registre détaillé : un champ absent n'a pas été vidé, il a été perdu.
    const lost = (['beneficiary', 'reason', 'proof', 'source', 'budgetMonth', 'withdrawalId', 'use'] as const).filter((f) => k[f] && e[f] === undefined)
    const y = lost.length ? { ...e, ...Object.fromEntries(lost.map((f) => [f, k[f]])) } : e
    if (!k.refunds?.length || y.refunds !== undefined || refundedAmount(k) > paidAmount(y)) return lost.length ? y : null
    notes.push(`Le remboursement de « ${y.title} » avait disparu, car un appareil utilise une version plus ancienne. Il est rétabli : retirez-le à nouveau si c’était voulu, et rechargez l’application sur l’autre appareil.`)
    return { ...y, refunds: k.refunds }
  })
  const recurring = mend(incoming.recurring, known.recurring, (y, k): Recurring | null => {
    if (!k.former?.length || y.former !== undefined) return null
    return { ...y, former: k.former, ...(y.amount === k.amount ? {} : changeAmount({ ...k, start: y.start }, y.amount, y.updatedAt.slice(0, 7) + '-01')) }
  })
  const transfers = mend(incoming.transfers, known.transfers, (y, k) => {
    const same = y.fromId === k.fromId && y.toId === k.toId, use = same && k.use && !y.use, back = same && k.rebuilds && !y.rebuilds
    return use || back ? { ...y, ...(use ? { use: k.use } : {}), ...(back ? { rebuilds: k.rebuilds } : {}) } : null
  })
  const budgets = mend(incoming.budgets, known.budgets, (y, k) => {
    const lost = (['changes', 'lineNotes', 'saving', 'log'] as const).filter((f) => k[f] && y[f] === undefined)
    return lost.length ? { ...y, ...Object.fromEntries(lost.map((f) => [f, k[f]])) } : null
  })
  const plain = (n: 'adjustments' | 'accounts') => mend(incoming[n] as Base[], known[n] as Base[], () => null)
  const next = { ...incoming, entries, recurring, budgets, transfers, adjustments: plain('adjustments'), accounts: plain('accounts') } as Doc
  return (['entries', 'recurring', 'transfers', 'budgets', 'adjustments', 'accounts'] as const).every((n) => next[n] === incoming[n]) ? { doc: incoming, notes } : { doc: checkDoc(next), notes }
}

export interface Merged { doc: Doc; notes: string[] }
export function merge(base: Doc, mine: Doc, theirs: Doc, now: string): Merged {
  if (same(mine, theirs) || same(base, mine)) return { doc: theirs, notes: [] }
  if (same(base, theirs)) return { doc: mine, notes: [] }
  const notes: string[] = [], next = { ...theirs } as Doc
  const put = (n: CollectionName, l: Base[]) => { (next as unknown as Record<string, unknown>)[n] = l }
  for (const n of NAMES) {
    const b = new Map((base[n] as Base[]).map((x) => [x.id, x])), m = new Map((mine[n] as Base[]).map((x) => [x.id, x])), t = new Map((theirs[n] as Base[]).map((x) => [x.id, x]))
    const list: Base[] = []
    for (const id of new Set([...t.keys(), ...m.keys()])) {
      const o = b.get(id), x = m.get(id), y = t.get(id)
      // Absente d'un côté alors qu'elle existait : ce côté a remplacé tout le budget. Elle ne revient que si l'autre l'a modifiée.
      if (!x || !y) { const only = (x ?? y)!; if (!o || content(only) !== content(o)) list.push(only); continue }
      if (same(x, y) || same(x, o)) { list.push(y); continue }
      if (same(y, o)) { list.push(x); continue }
      const cx = content(x), cy = content(y), co = content(o)
      if (cx === cy || cx === co) { list.push(y); continue }
      if (cy === co) { list.push(x); continue }
      if ((DISPUTABLE as readonly string[]).includes(n)) { const j = join(n as Disputable, o, x, y, now); list.push(j.kept); if (j.note) notes.push(j.note); continue }
      const [kept, other] = stamp(x) > stamp(y) ? [x, y] : [y, x]
      list.push(n === 'budgets' ? bothLogs(setAside(kept, other, now) as Budget, other as Budget) : setAside(kept, other, now))
      notes.push(`« ${nameOf(kept)} » a été modifié sur deux appareils. La version la plus récente est gardée, l’autre figure dans son historique.`)
    }
    put(n, list)
  }

  const known = (n: CollectionName) => new Set((theirs[n] as Base[]).map((x) => x.id))
  const bin = (x: Base): Base => ({ ...x, deletedAt: now, updatedAt: now, history: [...x.history, { at: now, action: 'écartée : déjà saisie sur un autre appareil' }] })
  // Même échéance saisie des deux côtés : une seule compte, l'autre part à la corbeille.
  const moved = new Map<string, Entry>(), theirEntries = known('entries'), occurrence = new Map<string, Entry>()
  const keyOf = (e: Entry) => (e.recurringId && !e.deletedAt ? e.recurringId + '|' + e.occurrence : '')
  for (const e of next.entries) if (theirEntries.has(e.id) && keyOf(e)) occurrence.set(keyOf(e), e)
  put('entries', next.entries.map((e) => {
    if (theirEntries.has(e.id) || !keyOf(e)) return e
    if (!occurrence.has(keyOf(e))) { occurrence.set(keyOf(e), e); return e }
    const twin = occurrence.get(keyOf(e))!, fresh = e.payments.filter((p) => !twin.payments.some((q) => q.amount === p.amount))
    // Deux règlements différents de la même échéance : ce sont deux paiements, pas un doublon.
    if (fresh.length) {
      const all = { ...twin, payments: [...twin.payments, ...e.payments] }, fits = fresh.length === e.payments.length && paidAmount(all) <= twin.amount
      moved.set(twin.id, { ...(fits ? all : { ...twin, dispute: { at: now, other: { ...fieldsOf(twin), amount: e.amount, payments: e.payments } } }), updatedAt: now, history: [...twin.history, { at: now, action: 'saisies réunies' }] })
      notes.push(fits ? `« ${e.title} » : les paiements saisis sur deux appareils sont tous gardés.` : `« ${e.title} » a reçu deux versions différentes sur deux appareils. Les deux sont gardées : choisissez la bonne dans « Mon mois ».`)
      return bin(e)
    }
    notes.push(`« ${e.title} » du ${showDate(e.occurrence!)} était déjà enregistré sur un autre appareil. Votre saisie est dans la corbeille : rien n’est compté deux fois.`)
    return bin(e)
  }))
  if (moved.size) put('entries', next.entries.map((e) => moved.get(e.id) ?? e))
  // Un seul budget par mois et par devise.
  const theirBudgets = known('budgets'), budgets: Budget[] = next.budgets.filter((b) => theirBudgets.has(b.id))
  for (const b of next.budgets) {
    if (theirBudgets.has(b.id)) continue
    const i = budgets.findIndex((x) => x.month === b.month && x.currency === b.currency)
    if (i < 0) { budgets.push(b); continue }
    const twin = budgets[i]!
    if (twin.deletedAt && !b.deletedAt) { budgets[i] = { ...b, id: twin.id, createdAt: twin.createdAt, history: [...twin.history, ...b.history] }; continue }
    if (b.deletedAt || (same(twin.lines, b.lines) && same(twin.income, b.income) && same(twin.unused ?? [], b.unused ?? []))) continue
    budgets[i] = bothLogs(setAside(twin, b, now) as Budget, b)
    notes.push(`Le budget de ${showMonth(b.month).toLowerCase()} en ${LABEL[b.currency]} a été préparé sur deux appareils. Celui déjà partagé est gardé, l’autre figure dans son historique.`)
  }
  put('budgets', budgets)
  const theirRates = known('rates'), dates = new Map(next.rates.filter((r) => theirRates.has(r.id) && !r.deletedAt).map((r) => [r.date, r]))
  put('rates', next.rates.map((r) => {
    const twin: Rate | undefined = theirRates.has(r.id) || r.deletedAt ? undefined : dates.get(r.date)
    if (!twin) return r
    if (twin.xofPerCad !== r.xofPerCad) notes.push(`Deux taux ont été saisis pour le ${showDate(r.date)}. Le premier partagé est gardé, l’autre est dans la corbeille.`)
    return bin(r)
  }))

  // Une fiche supprimée d'un côté mais utilisée de l'autre revient : aucun mouvement ne reste sans compte ni catégorie.
  for (const n of ['accounts', 'categories', 'members', 'recurring'] as const) {
    const alive = new Set([...mine[n], ...theirs[n]].filter((x) => !x.deletedAt).map((x) => x.id)), frozen = { ...next }
    put(n, (next[n] as Base[]).map((x) => {
      if (!x.deletedAt || !alive.has(x.id) || !usage(frozen, n, x.id)) return x
      const { deletedAt: _d, ...r } = x
      notes.push(`« ${nameOf(x)} » a été supprimé sur un appareil mais sert sur l’autre : la fiche est conservée.`)
      return { ...r, updatedAt: now, history: [...x.history, { at: now, action: 'restauration' }] }
    }))
  }
  // Changer la devise d'un compte qui vient de recevoir des mouvements fausserait leur montant.
  for (const a of next.accounts) {
    const before = [...mine.accounts, ...theirs.accounts].filter((x) => x.id === a.id)
    if (before.some((x) => x.currency !== a.currency) && movements({ ...next }, a.id).length) throw new Error(`La devise du compte « ${a.name} » a changé pendant qu’il servait sur un autre appareil.`)
  }

  const pick = <T extends object>(b: T, m: T, t: T): T => { const out = { ...t } as Record<string, unknown>, bb = b as Record<string, unknown>; for (const [k, v] of Object.entries(m)) if (!same(v, bb[k])) out[k] = v; return out as T }
  next.settings = pick(base.settings, mine.settings, theirs.settings)
  // Un budget écarté peut emporter l'eau minérale ajoutée sur l'autre appareil : la mise à jour la remettra.
  if (next.settings.mineralStart && !base.settings.mineralStart && lacksMineral(next, now.slice(0, 10))) { const { mineralStart: _m, ...s } = next.settings; next.settings = s }
  const monthly = { ...theirs.monthNotes }, bn = base.monthNotes ?? {}, mn = mine.monthNotes ?? {}
  for (const k of new Set([...Object.keys(bn), ...Object.keys(mn)])) {
    if (mn[k] === bn[k] || mn[k] === monthly[k]) continue
    if (monthly[k] === bn[k]) { if (mn[k] === undefined) delete monthly[k]; else monthly[k] = mn[k]!; continue }
    if (!mn[k]) continue
    monthly[k] = monthly[k] ? monthly[k] + '\n' + mn[k] : mn[k]!
    notes.push(`Les notes de ${showMonth(k).toLowerCase()} ont été écrites sur deux appareils : les deux textes sont réunis.`)
  }
  if (theirs.monthNotes || Object.keys(monthly).length) next.monthNotes = monthly
  return { doc: checkDoc(next), notes }
}
