/**
 * Fusion de deux versions du budget issues d'une même base, fiche par fiche.
 * Une fiche touchée d'un seul côté garde cette modification. Touchée des deux côtés, la plus récente l'emporte :
 * l'autre version va dans son historique et le foyer en est averti. Le résultat repasse par `checkDoc`.
 */
import { checkDoc } from './check'
import { usage } from './commands'
import { movements } from './engine'
import { showDate, showMonth } from './dates'
import { LABEL } from './money'
import type { Base, Budget, CollectionName, Doc, Entry, Rate } from './types'

const NAMES: CollectionName[] = ['members', 'accounts', 'categories', 'recurring', 'entries', 'transfers', 'adjustments', 'budgets', 'goals', 'rates']
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
/** Contenu utile : ni l'historique ni les horodatages, qui changent sans que la fiche change. */
const content = (x: Base | undefined) => { if (!x) return ''; const { history: _h, updatedAt: _u, createdAt: _c, ...r } = x; return JSON.stringify(Object.entries(r).sort(([a], [b]) => (a < b ? -1 : 1))) }
const fieldsOf = (x: Base) => { const { id: _i, history: _h, updatedAt: _u, createdAt: _c, ...r } = x; return r as Record<string, unknown> }
/** Une suppression de la version 3.1 ne datait que `deletedAt`. */
const stamp = (x: Base) => (x.deletedAt && x.deletedAt > x.updatedAt ? x.deletedAt : x.updatedAt)
const setAside = (kept: Base, other: Base, now: string): Base => ({ ...kept, history: [...kept.history, { at: now, action: 'autre version écartée', before: fieldsOf(other) }] })
const nameOf = (x: Base) => { const y = x as { title?: string; name?: string; reason?: string; date?: string; month?: string }; return y.title ?? y.name ?? y.reason ?? (y.month ? 'Budget de ' + showMonth(y.month).toLowerCase() : y.date ? 'Fiche du ' + showDate(y.date) : 'Fiche') }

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
      const [kept, other] = stamp(x) > stamp(y) ? [x, y] : [y, x]
      list.push(setAside(kept, other, now))
      notes.push(`« ${nameOf(kept)} » a été modifié sur deux appareils. La version la plus récente est gardée, l’autre figure dans son historique.`)
    }
    put(n, list)
  }

  const known = (n: CollectionName) => new Set((theirs[n] as Base[]).map((x) => x.id))
  const bin = (x: Base): Base => ({ ...x, deletedAt: now, updatedAt: now, history: [...x.history, { at: now, action: 'écartée : déjà saisie sur un autre appareil' }] })
  // Même échéance saisie des deux côtés : une seule compte, l'autre part à la corbeille.
  const theirEntries = known('entries'), occurrence = new Map<string, Entry>()
  const keyOf = (e: Entry) => (e.recurringId && !e.deletedAt ? e.recurringId + '|' + e.occurrence : '')
  for (const e of next.entries) if (theirEntries.has(e.id) && keyOf(e)) occurrence.set(keyOf(e), e)
  put('entries', next.entries.map((e) => {
    if (theirEntries.has(e.id) || !keyOf(e)) return e
    if (!occurrence.has(keyOf(e))) { occurrence.set(keyOf(e), e); return e }
    notes.push(`« ${e.title} » du ${showDate(e.occurrence!)} était déjà enregistré sur un autre appareil. Votre saisie est dans la corbeille : rien n’est compté deux fois.`)
    return bin(e)
  }))
  // Un seul budget par mois et par devise.
  const theirBudgets = known('budgets'), budgets: Budget[] = next.budgets.filter((b) => theirBudgets.has(b.id))
  for (const b of next.budgets) {
    if (theirBudgets.has(b.id)) continue
    const i = budgets.findIndex((x) => x.month === b.month && x.currency === b.currency)
    if (i < 0) { budgets.push(b); continue }
    const twin = budgets[i]!
    if (twin.deletedAt && !b.deletedAt) { budgets[i] = { ...b, id: twin.id, createdAt: twin.createdAt, history: [...twin.history, ...b.history] }; continue }
    if (b.deletedAt || (same(twin.lines, b.lines) && same(twin.income, b.income))) continue
    budgets[i] = setAside(twin, b, now) as Budget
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
