/**
 * Reprise d'une sauvegarde de la version 1 (« budget-famille-v1 »). L'original n'est jamais modifié.
 * Après conversion, chaque total mensuel et chaque projet est recalculé par le nouveau moteur et comparé
 * à l'ancien calcul ; tout écart fait échouer la reprise.
 */
import { addMonths, isDate, isMonth, monthOf, type ISODate, type Month } from './dates'
import { emptyDoc } from './defaults'
import { balance, flows } from './engine'
import { checkDoc } from './check'
import type { Currency } from './money'
import type { Base, Budget, Category, Doc } from './types'

interface OldOp { id: string; t: number; n: number; date: string; person: string; cat?: string; goal?: string; note?: string }
interface OldGoal { id: string; name: string; inv?: boolean; start?: number | string; target: number; end?: string }
interface OldExtra { name: string; amount: number; fixed: boolean; once?: boolean; from: string }
interface OldBook { ops: OldOp[]; goals: OldGoal[]; plans: Record<string, (number | null)[]>; extra?: OldExtra[]; groups?: Record<string, boolean[]> }
export interface OldData extends OldBook { cad?: OldBook; profile?: { base: number[]; school: OldExtra } }

const NAMES = ['Loyer', 'Électricité', 'Internet', 'Eau', 'Alimentation', 'Transport', 'Santé', 'Famille', 'Loisirs', 'Autres']
const IDS = ['logement', 'electricite', 'internet', 'eau', 'alimentation', 'transport', 'sante', 'famille', 'loisirs', 'autres'].map((x) => 'cat-' + x)
const INCOME: Record<string, string> = { Salaire: 'rev-1', Prime: 'rev-2', 'Revenus de placement': 'rev-7', 'Autres revenus': 'rev-9' }

export function legacyPeople(data: OldData): string[] {
  return [...new Set([...(data.ops ?? []), ...(data.cad?.ops ?? [])].map((o) => o.person || 'Compte commun'))]
}

/** Règle de l'ancienne application : dernier plan connu à cette date, postes personnalisés compris. */
function oldPlan(book: OldBook, base: number[], extras: OldExtra[], m: Month): number[] {
  const keys = Object.keys(book.plans).filter((k) => k <= m).sort()
  const core = (keys.length ? book.plans[keys.at(-1)!]! : base).slice(0, 12).map((x) => x ?? 0)
  const more = extras.map((x, i) => {
    const k = keys.filter((p) => (!x.once || p === m) && book.plans[p]![12 + i] != null).at(-1)
    return k ? book.plans[k]![12 + i]! : m >= x.from && (!x.once || m === x.from) ? x.amount : 0
  })
  return [...core, ...more]
}

export interface LegacyReport { doc: Doc; operations: number; goals: number; budgets: number; compared: number }

export function convertLegacy(data: OldData, people: Record<string, string>, clock: { today: ISODate; now: string }): LegacyReport {
  if (!Array.isArray(data?.ops) || !Array.isArray(data.goals) || !data.plans) throw new Error('Sauvegarde de la version 1 illisible.')
  const doc = emptyDoc()
  const meta = (id: string): Base => ({ id, createdAt: clock.now, updatedAt: clock.now, history: [{ at: clock.now, action: 'création', before: { origine: 'Reprise version 1' } }] })
  let compared = 0, budgets = 0
  // Chaque nom doit être rattaché à un profil existant ou devenir une nouvelle personne.
  const member = new Map<string, string>()
  for (const name of legacyPeople(data)) {
    const target = people[name]
    if (target && doc.members.some((m) => m.id === target)) {
      member.set(name, target)
      if (target !== 'mem-commun') doc.members = doc.members.map((m) => (m.id === target ? { ...m, name } : m))
    } else {
      const m = { ...meta(crypto.randomUUID()), name, common: false }
      doc.members.push(m); member.set(name, m.id)
    }
  }
  const books: [Currency, OldBook][] = [['XOF', data], ...(data.cad ? [['CAD', data.cad] as [Currency, OldBook]] : [])]
  for (const [currency, book] of books) {
    if (!book.ops.length && !book.goals.length && !Object.keys(book.plans).length && !(currency === 'XOF' && data.profile)) continue
    const extras = [...(currency === 'XOF' && data.profile?.school ? [data.profile.school] : []), ...(book.extra ?? [])]
    const base = currency === 'XOF' && data.profile ? data.profile.base : Array<number>(12).fill(0)
    for (const o of book.ops) if (!isDate(o.date) || !(o.n >= 0)) throw new Error('Opération illisible dans la sauvegarde.')
    const dates = book.ops.map((o) => o.date).sort()
    const openingDate = dates[0] && dates[0] < clock.today ? dates[0] : clock.today
    const tag = currency === 'XOF' ? 'FCFA' : 'CAD'
    const main = { ...meta('v1-principal-' + currency), name: 'Compte repris ' + tag, type: 'banque' as const, currency, opening: 0, openingDate, ownerId: 'mem-commun', archived: false }
    doc.accounts.push(main)

    const groupKey = Object.keys(book.groups ?? {}).sort().at(-1)
    const groups = groupKey ? book.groups![groupKey]! : []
    const catIds = new Map<string, string>(NAMES.map((n, i) => [n, IDS[i]!]))
    extras.forEach((x, i) => {
      const same = doc.categories.find((c) => c.kind === 'depense' && c.name === x.name)
      const id = same?.id ?? crypto.randomUUID()
      if (!same) doc.categories.push({ ...meta(id), name: x.name, kind: 'depense', nature: (groups[10 + i] ?? x.fixed) ? 'fixe' : 'variable', obligatory: x.name === 'Scolarité', archived: false })
      catIds.set(x.name, id)
    })
    groups.slice(0, 10).forEach((fixed, i) => {
      if (currency === 'XOF') doc.categories = doc.categories.map((c) => (c.id === IDS[i] ? { ...c, nature: fixed ? 'fixe' : 'variable' } : c))
    })
    const category = (name: string, kind: Category['kind']): Category => {
      const id = kind === 'revenu' ? INCOME[name] : catIds.get(name)
      const found = doc.categories.find((c) => c.id === id) ?? doc.categories.find((c) => c.kind === kind && c.name === name)
      if (found) return found
      const c: Category = { ...meta(crypto.randomUUID()), name: name || 'Sans catégorie', kind, nature: 'variable', obligatory: false, archived: false }
      doc.categories.push(c)
      return c
    }

    const goalAccount = new Map<string, string>()
    for (const g of book.goals) {
      const id = 'v1-compte-' + g.id
      const taken = new Set(doc.accounts.map((a) => a.name))
      const name = taken.has(g.name) ? `${g.name} (${tag} ${goalAccount.size + 1})` : g.name
      doc.accounts.push({ ...meta(id), name, type: g.inv ? 'placement' : 'epargne', currency, opening: Number(g.start) || 0, openingDate, ownerId: 'mem-commun', archived: false })
      doc.goals.push({ ...meta(g.id), name: g.name, kind: g.inv ? 'placement' : 'projet', accountId: id, target: Math.max(1, Number(g.target)), priority: 'normale', note: '', archived: false, ...(isMonth(g.end) ? { end: g.end } : {}) })
      goalAccount.set(g.id, id)
    }
    for (const o of book.ops) {
      if (!o.n) continue
      if (o.t < 2) {
        const c = category(o.cat ?? '', o.t === 0 ? 'revenu' : 'depense')
        // Une opération datée dans le futur reste « à payer » : elle ne peut pas avoir déjà touché un compte.
        const paid = o.date <= clock.today
        doc.entries.push({ ...meta(o.id), kind: c.kind, title: o.note?.trim() || c.name, amount: o.n, currency, categoryId: c.id, memberId: member.get(o.person || 'Compte commun')!, date: o.date,
          nature: c.nature, obligatory: c.obligatory, unplanned: false, note: '', payments: paid ? [{ id: 'v1-' + o.id, date: o.date, accountId: main.id, amount: o.n, accountAmount: o.n, method: 'Autre' }] : [] })
      } else {
        const g = goalAccount.get(o.goal ?? '')
        if (!g) throw new Error('Un versement vise un projet absent de la sauvegarde.')
        const out = o.t < 4
        doc.transfers.push({ ...meta(o.id), fromId: out ? main.id : g, toId: out ? g : main.id, date: o.date, sent: o.n, fees: 0, received: o.n, rateSource: '', note: o.note ?? '' })
      }
    }

    // Budgets : chaque mois reçoit sa propre copie, ce qui fige l'historique.
    const first = [...Object.keys(book.plans), ...dates.map(monthOf), monthOf(clock.today)].filter(isMonth).sort()[0]!
    const last = [monthOf(clock.today), ...Object.keys(book.plans)].sort().at(-1)!
    for (let m = first; m <= last; m = addMonths(m, 1)) {
      const p = oldPlan(book, base, extras, m)
      const income = p[0]! + p[1]!
      const byCat = new Map<string, number>()
      ;[...NAMES, ...extras.map((x) => x.name)].forEach((n, i) => { const v = p[i + 2] ?? 0; if (v) byCat.set(catIds.get(n)!, (byCat.get(catIds.get(n)!) ?? 0) + v) })
      if (!income && !byCat.size) continue
      const b: Budget = { ...meta(`v1-budget-${m}-${currency}`), month: m, currency, income: { initial: income, revised: income }, lines: [...byCat].map(([categoryId, v]) => ({ categoryId, initial: v, revised: v })) }
      doc.budgets.push(b); budgets++
    }

    // Contrôle : anciens totaux contre nouveau moteur.
    // Copie : les calculs sont gardés par document, et celui-ci se remplit encore devise après devise.
    const now = { ...doc }, fl = flows(now).filter((f) => f.currency === currency)
    for (const m of new Set(dates.map(monthOf))) for (const t of [0, 1]) {
      const before = book.ops.filter((o) => o.t === t && monthOf(o.date) === m && o.date <= clock.today).reduce((a, o) => a + o.n, 0)
      const after = fl.filter((f) => f.kind === (t ? 'depense' : 'revenu') && monthOf(f.date) === m).reduce((a, f) => a + f.amount, 0)
      if (before !== after) throw new Error(`Écart de reprise sur ${m}.`)
      compared++
    }
    for (const g of book.goals) {
      const before = (Number(g.start) || 0) + book.ops.filter((o) => o.goal === g.id && o.t > 1).reduce((a, o) => a + (o.t < 4 ? o.n : -o.n), 0)
      const account = doc.accounts.find((a) => a.id === goalAccount.get(g.id))!
      if (before !== balance(now, account, '2150-12-31')) throw new Error(`Écart de reprise sur « ${g.name} ».`)
      compared++
    }
  }
  checkDoc(doc)
  return { doc, operations: doc.entries.length + doc.transfers.length, goals: doc.goals.length, budgets, compared }
}
