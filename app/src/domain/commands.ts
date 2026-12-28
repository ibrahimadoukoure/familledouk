/** Toutes les écritures passent par ici : validation, identifiant, horodatage et historique. */
import { MAX_MINOR, parseRate, type Currency } from './money'
import { isDate, isMonth, monthOf, type ISODate } from './dates'
import { live, movements, paidAmount, refundedAmount } from './engine'
import { owedOn } from './debts'
import { FEES_CATEGORY, LIQUID } from './defaults'
import type { Base, Budget, CollectionName, Doc, Draft, Entry, Errors, HistoryItem, Payment, RecordOf, Settings } from './types'

export class InvalidError extends Error {
  constructor(public errors: Errors) { super(Object.values(errors)[0] ?? 'Saisie invalide') }
}
/** `by` : appareil qui enregistre, inscrit dans l'historique en budget partagé. */
export interface Clock { today: ISODate; now: string; by?: string }
const step = (c: Clock, action: HistoryItem['action'], before?: Record<string, unknown>): HistoryItem => ({ at: c.now, action, ...(before ? { before } : {}), ...(c.by ? { by: c.by } : {}) })

const positive = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= MAX_MINOR
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_MINOR
const fold = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f’']/g, '').replace(/\s+/g, ' ')

type Validator<K extends CollectionName> = (doc: Doc, r: Draft<RecordOf<K>>, today: ISODate, old?: RecordOf<K>) => Errors
const alive = (list: Base[], id: string | undefined) => list.some((x) => x.id === id && !x.deletedAt)

function checkMove(doc: Doc, accountId: string, date: ISODate, today: ISODate, e: Errors, dateKey = 'date', accountKey = 'accountId') {
  const a = doc.accounts.find((x) => x.id === accountId && !x.deletedAt)
  if (!a) e[accountKey] = 'Choisissez un compte.'
  if (!isDate(date)) e[dateKey] = 'Indiquez une date valide.'
  else if (date > today) e[dateKey] = 'Un mouvement réel ne peut pas être daté dans le futur. Laissez l’opération « à payer » ou « attendue ».'
  else if (a && date < a.openingDate) e[dateKey] = `Date antérieure au solde d’ouverture du compte « ${a.name} » (${a.openingDate}).`
}

const validators: { [K in CollectionName]: Validator<K> } = {
  members(doc, r) {
    const e: Errors = {}
    if (!r.name.trim()) e.name = 'Indiquez un nom.'
    else if (live(doc.members).some((m) => m.id !== r.id && fold(m.name) === fold(r.name))) e.name = 'Ce nom existe déjà.'
    return e
  },
  accounts(doc, r, today, old) {
    const e: Errors = {}
    if (!r.name.trim()) e.name = 'Donnez un nom au compte.'
    else if (live(doc.accounts).some((a) => a.id !== r.id && fold(a.name) === fold(r.name))) e.name = 'Un compte porte déjà ce nom.'
    if (!Number.isSafeInteger(r.opening) || Math.abs(r.opening) > MAX_MINOR) e.opening = 'Indiquez un montant valide (0 si le compte est vide).'
    if (!isDate(r.openingDate)) e.openingDate = 'Indiquez une date valide.'
    else if (r.openingDate > today) e.openingDate = 'La date d’ouverture ne peut pas être dans le futur.'
    if (!alive(doc.members, r.ownerId)) e.ownerId = 'Choisissez un titulaire.'
    if (old) {
      const m = movements(doc, old.id)
      if (m.length && old.currency !== r.currency) e.currency = 'La devise ne peut plus changer : ce compte a déjà des mouvements.'
      if (m.length && LIQUID.includes(old.type) !== LIQUID.includes(r.type)) e.type = 'Ce compte a déjà des mouvements : créez un autre compte et faites un virement.'
      if (LIQUID.includes(r.type) && live(doc.goals).some((g) => g.accountId === old.id)) e.type = 'Ce compte porte un objectif : il doit rester en épargne ou placement.'
      if (!e.openingDate && m.some((x) => x.date < r.openingDate)) e.openingDate = 'Des mouvements existent avant cette date.'
    }
    return e
  },
  categories(doc, r, _t, old) {
    const e: Errors = {}
    if (!r.name.trim()) e.name = 'Donnez un nom à la catégorie.'
    else if (live(doc.categories).some((c) => c.id !== r.id && c.kind === r.kind && fold(c.name) === fold(r.name))) e.name = 'Cette catégorie existe déjà.'
    if (r.parentId) {
      const p = doc.categories.find((c) => c.id === r.parentId && !c.deletedAt)
      if (!p || p.parentId || p.id === r.id || p.kind !== r.kind) e.parentId = 'Choisissez une catégorie principale.'
      else if (old && live(doc.categories).some((c) => c.parentId === old.id)) e.parentId = 'Cette catégorie a déjà des sous-catégories.'
    }
    return e
  },
  entries(doc, r, today, old) {
    const e: Errors = {}
    if (!r.title.trim()) e.title = 'Donnez un intitulé.'
    if (!positive(r.amount)) e.amount = 'Indiquez un montant supérieur à zéro.'
    if (!isDate(r.date)) e.date = 'Indiquez une date valide.'
    if (r.due !== undefined && !isDate(r.due)) e.due = 'Indiquez une échéance valide.'
    if (!live(doc.categories).some((c) => c.id === r.categoryId && c.kind === r.kind)) e.categoryId = 'Choisissez une catégorie.'
    if (!alive(doc.members, r.memberId)) e.memberId = 'Choisissez une personne ou « Commun ».'
    for (const p of r.payments) {
      if (!positive(p.amount)) e.paid = 'Indiquez un montant payé supérieur à zéro.'
      if (!positive(p.accountAmount)) e.accountAmount = 'Indiquez le montant réellement passé sur le compte.'
      checkMove(doc, p.accountId, p.date, today, e, 'payDate')
      const a = doc.accounts.find((x) => x.id === p.accountId)
      if (a && a.currency === r.currency && p.accountAmount !== p.amount) e.accountAmount = 'Même devise : les deux montants doivent être égaux.'
    }
    for (const p of r.refunds ?? []) {
      if (r.kind !== 'depense') e.refund = 'Seule une dépense se rembourse.'
      if (!positive(p.amount)) e.refund = 'Indiquez un montant remboursé supérieur à zéro.'
      if (!positive(p.accountAmount)) e.refundAccountAmount = 'Indiquez le montant réellement reçu sur le compte.'
      checkMove(doc, p.accountId, p.date, today, e, 'refundDate', 'refundAccountId')
      const a = doc.accounts.find((x) => x.id === p.accountId)
      if (a && a.currency === r.currency && p.accountAmount !== p.amount) e.refundAccountAmount = 'Même devise : les deux montants doivent être égaux.'
    }
    if (!e.refund && refundedAmount(r as Entry) > paidAmount(r as Entry)) e.refund = 'Les remboursements dépassent ce qui a été payé. Corrigez d’abord les remboursements.'
    // À chaque date, la somme rendue ne peut pas dépasser la somme déjà payée. Une fiche ancienne non retouchée n'est pas refusée.
    const touched = !old || JSON.stringify([old.payments, old.refunds ?? []]) !== JSON.stringify([r.payments, r.refunds ?? []])
    const upTo = (l: Payment[] | undefined, d: ISODate) => (l ?? []).filter((p) => p.date <= d).reduce((n, p) => n + p.amount, 0)
    if (!e.refund && !e.refundDate && touched && r.refunds?.some((p) => upTo(r.refunds, p.date) > upTo(r.payments, p.date))) e.refundDate = 'Ce remboursement est daté avant le paiement qu’il rembourse. Vérifiez les deux dates.'
    if (!e.amount && !e.paid && paidAmount(r as Entry) > r.amount) e.paid = 'Le total payé dépasse le montant de l’opération.'
    if (r.recurringId && live(doc.entries).some((x) => x.id !== r.id && x.recurringId === r.recurringId && x.occurrence === r.occurrence))
      e.title = 'Cette échéance est déjà enregistrée.'
    return e
  },
  recurring(doc, r, _t, old) {
    const e: Errors = {}
    if (!r.title.trim()) e.title = 'Donnez un intitulé.'
    if (!positive(r.amount)) e.amount = 'Indiquez un montant prévu supérieur à zéro.'
    if (!isDate(r.start)) e.start = 'Indiquez la première échéance.'
    if (r.end !== undefined && (!isDate(r.end) || r.end < r.start)) e.end = 'La fin doit suivre la première échéance.'
    if (r.frequency === 'perso' && !(Number.isInteger(r.every) && r.every >= 1 && r.every <= 366)) e.every = 'Indiquez un nombre entre 1 et 366.'
    if (!live(doc.categories).some((c) => c.id === r.categoryId && c.kind === r.kind)) e.categoryId = 'Choisissez une catégorie.'
    if (!alive(doc.members, r.memberId)) e.memberId = 'Choisissez une personne.'
    if (r.accountId && !alive(doc.accounts, r.accountId)) e.accountId = 'Choisissez un compte.'
    if (r.auto && !r.accountId && !e.accountId) e.accountId = 'Choisissez le compte qui reçoit ce revenu.'
    if (old && live(doc.entries).some((x) => x.recurringId === old.id) &&
      (old.start !== r.start || old.frequency !== r.frequency || old.every !== r.every || old.unit !== r.unit || old.currency !== r.currency))
      e.start = 'Des échéances sont déjà enregistrées. Pour changer le rythme, archivez cette charge et créez-en une nouvelle.'
    return e
  },
  transfers(doc, r, today) {
    const e: Errors = {}
    checkMove(doc, r.fromId, r.date, today, e, 'date', 'fromId')
    checkMove(doc, r.toId, r.date, today, e, 'date', 'toId')
    if (r.fromId && r.fromId === r.toId) e.toId = 'Choisissez deux comptes différents.'
    if (!positive(r.sent)) e.sent = 'Indiquez le montant envoyé.'
    if (!natural(r.fees)) e.fees = 'Indiquez des frais valides (0 si aucun).'
    if (!positive(r.received)) e.received = 'Indiquez le montant reçu.'
    const cur = (id: string) => doc.accounts.find((a) => a.id === id)?.currency
    if (!e.received && cur(r.fromId) === cur(r.toId) && r.sent !== r.received)
      e.received = 'Même devise : le montant reçu doit égaler le montant envoyé. Saisissez l’écart en frais.'
    return e
  },
  adjustments(doc, r, today) {
    const e: Errors = {}
    checkMove(doc, r.accountId, r.date, today, e)
    if (!Number.isSafeInteger(r.amount) || !r.amount) e.amount = 'Aucun écart à enregistrer.'
    if (!r.reason.trim()) e.reason = 'Indiquez le motif de l’écart.'
    return e
  },
  budgets(doc, r, today, old) {
    const e: Errors = {}
    if (!isMonth(r.month)) e.month = 'Mois invalide.'
    else if (r.month < monthOf(today) && !(old && JSON.stringify([old.lines, old.income]) === JSON.stringify([r.lines, r.income]))) e.month = 'Le budget d’un mois passé est figé.'
    if (live(doc.budgets).some((b) => b.id !== r.id && b.month === r.month && b.currency === r.currency)) e.month = 'Ce budget existe déjà.'
    if (!natural(r.income.initial) || !natural(r.income.revised)) e.income = 'Montant de revenus invalide.'
    if (r.lines.some((l) => !natural(l.initial) || !natural(l.revised))) e.lines = 'Une enveloppe a un montant invalide.'
    if (new Set(r.lines.map((l) => l.categoryId)).size !== r.lines.length) e.lines = 'Une catégorie apparaît deux fois.'
    return e
  },
  goals(doc, r) {
    const e: Errors = {}
    if (!r.name.trim()) e.name = 'Donnez un nom.'
    if (!positive(r.target)) e.target = 'Indiquez un objectif supérieur à zéro.'
    if (r.end !== undefined && !isMonth(r.end)) e.end = 'Échéance invalide.'
    const a = doc.accounts.find((x) => x.id === r.accountId && !x.deletedAt)
    if (!a || LIQUID.includes(a.type)) e.accountId = 'Associez un compte d’épargne ou de placement.'
    else if (live(doc.goals).some((g) => g.id !== r.id && g.accountId === r.accountId)) e.accountId = 'Ce compte est déjà associé à un autre objectif.'
    return e
  },
  debts(doc, r, today, old) {
    const e: Errors = {}
    if (!r.name.trim()) e.name = r.kind === 'tontine' ? 'Donnez un nom à la tontine.' : 'Indiquez la personne ou l’organisme.'
    if (!natural(r.amount) || (!r.amount && r.kind !== 'tontine' && !r.payments.length)) e.amount = 'Indiquez un montant supérieur à zéro.'
    if (r.share !== undefined && !positive(r.share)) e.share = 'Indiquez un montant supérieur à zéro.'
    if (r.kind === 'tontine' && !r.share) e.share ??= 'Indiquez la cotisation.'
    if (r.share !== undefined && !isDate(r.first)) e.first = 'Indiquez la date de la prochaine échéance.'
    if (r.kind === 'tontine') {
      if (!(Number.isInteger(r.rounds) && r.rounds! >= 2 && r.rounds! <= 200)) e.rounds = 'Entre 2 et 200 tours.'
      if (r.turn !== undefined && !(Number.isInteger(r.turn) && r.turn >= 1 && r.turn <= (r.rounds ?? 0))) e.turn = 'Votre tour doit être compris entre 1 et le nombre de tours.'
    }
    if (old?.payments.length && (old.currency !== r.currency || old.kind !== r.kind)) e.currency = 'Des mouvements existent déjà : le type et la devise ne changent plus.'
    for (const p of r.payments) {
      if (!positive(p.amount) || p.accountAmount !== p.amount) e.paid = 'Indiquez un montant supérieur à zéro.'
      checkMove(doc, p.accountId, p.date, today, e)
      const a = doc.accounts.find((x) => x.id === p.accountId)
      if (a && (a.currency !== r.currency || !LIQUID.includes(a.type))) e.accountId = 'Choisissez un compte courant dans la même devise.'
    }
    if (!e.amount && !e.paid && r.kind !== 'tontine' && owedOn(r) < 0) e.paid = 'Ce montant dépasse ce qui reste dû.'
    return e
  },
  rates(doc, r, today) {
    const e: Errors = {}
    if (!parseRate(r.xofPerCad)) e.xofPerCad = 'Indiquez un taux positif, 6 décimales au plus.'
    if (!isDate(r.date) || r.date > today) e.date = 'Indiquez la date du taux, passée ou du jour.'
    if (!r.source.trim()) e.source = 'Indiquez la source (banque, site, bureau de change…).'
    if (live(doc.rates).some((x) => x.id !== r.id && x.date === r.date)) e.date = 'Un taux existe déjà à cette date : modifiez-le.'
    return e
  },
}

export function validate<K extends CollectionName>(doc: Doc, name: K, draft: Draft<RecordOf<K>>, today: ISODate): Errors {
  const old = doc[name].find((x) => x.id === draft.id) as RecordOf<K> | undefined
  return validators[name](doc, draft, today, old)
}

/** Crée ou modifie une fiche. Lève InvalidError sans rien changer si la saisie est refusée. */
export function save<K extends CollectionName>(doc: Doc, name: K, draft: Draft<RecordOf<K>>, clock: Clock): Doc {
  const errors = validate(doc, name, draft, clock.today)
  if (Object.keys(errors).length) throw new InvalidError(errors)
  // Un seul budget par mois et par devise, corbeille comprise : en recréer un reprend la fiche supprimée.
  if (name === 'budgets' && !draft.id) {
    const b = draft as unknown as Draft<Budget>, twin = doc.budgets.find((x) => x.deletedAt && x.month === b.month && x.currency === b.currency)
    if (twin) {
      const { deletedAt: _d, ...kept } = twin
      return { ...doc, budgets: doc.budgets.map((x) => (x.id === twin.id ? { ...kept, ...b, id: twin.id, updatedAt: clock.now, history: [...twin.history, step(clock, 'restauration', { lines: twin.lines, income: twin.income })] } : x)) }
    }
  }
  const list = doc[name] as unknown as Base[]
  const old = list.find((x) => x.id === draft.id)
  const meta = ['id', 'createdAt', 'updatedAt', 'deletedAt', 'history', 'dispute']
  const fields = Object.fromEntries(Object.entries(draft).filter(([k, v]) => !meta.includes(k) && v !== undefined))
  if (!old) {
    const created = { id: draft.id ?? crypto.randomUUID(), createdAt: clock.now, updatedAt: clock.now,
      history: [step(clock, 'création')], ...fields }
    return { ...doc, [name]: [...list, created] }
  }
  const before: Record<string, unknown> = {}
  const o = old as unknown as Record<string, unknown>
  for (const k of new Set([...Object.keys(o), ...Object.keys(fields)]))
    if (!meta.includes(k) && JSON.stringify(o[k]) !== JSON.stringify(fields[k])) before[k] = o[k] ?? null
  if (!Object.keys(before).length) return doc
  const updated = { id: old.id, createdAt: old.createdAt, updatedAt: clock.now,
    history: [...old.history, step(clock, 'modification', before)], ...(old.dispute ? { dispute: old.dispute } : {}), ...fields }
  return { ...doc, [name]: list.map((x) => (x.id === old.id ? updated : x)) }
}

/** Une fiche utilisée ailleurs ne peut pas être supprimée : elle s'archive. */
export function usage(doc: Doc, name: CollectionName, id: string): string | null {
  const uses = (l: boolean, what: string) => (l ? what : null)
  switch (name) {
    case 'accounts': return uses(movements(doc, id).length > 0, 'Ce compte a des mouvements. Archivez-le.')
      ?? uses(live(doc.goals).some((g) => g.accountId === id), 'Ce compte porte un objectif.')
      ?? uses(live(doc.recurring).some((r) => r.accountId === id), 'Ce compte sert à une charge récurrente.')
    case 'categories': return uses(id === FEES_CATEGORY, 'Cette catégorie reçoit les frais de virement.')
      ?? uses([...live(doc.entries), ...live(doc.recurring)].some((e) => e.categoryId === id) || doc.budgets.some((b) => b.lines.some((l) => l.categoryId === id)), 'Cette catégorie est utilisée. Désactivez-la.')
      ?? uses(live(doc.categories).some((c) => c.parentId === id), 'Cette catégorie a des sous-catégories.')
    case 'members': return uses([...live(doc.entries), ...live(doc.recurring)].some((e) => e.memberId === id) || live(doc.accounts).some((a) => a.ownerId === id), 'Cette personne est liée à des opérations.')
      ?? uses(!!doc.members.find((m) => m.id === id)?.common, 'Le profil commun est nécessaire.')
    case 'recurring': return uses(live(doc.entries).some((e) => e.recurringId === id), 'Des échéances sont enregistrées. Archivez cette charge.')
    default: return null
  }
}

export function remove(doc: Doc, name: CollectionName, id: string, clock: Clock): Doc {
  const reason = usage(doc, name, id)
  if (reason) throw new InvalidError({ _: reason })
  if (name === 'budgets' && doc.budgets.find((b) => b.id === id)!.month < monthOf(clock.today)) throw new InvalidError({ _: 'Le budget d’un mois passé est figé.' })
  return { ...doc, [name]: (doc[name] as Base[]).map((x) => (x.id === id
    ? { ...x, deletedAt: clock.now, updatedAt: clock.now, history: [...x.history, step(clock, 'suppression')] } : x)) }
}

/** Sort une fiche de la corbeille, après les mêmes contrôles qu'une saisie. */
export function restore<K extends CollectionName>(doc: Doc, name: K, id: string, clock: Clock): Doc {
  const { deletedAt: _d, ...r } = (doc[name] as Base[]).find((x) => x.id === id)!
  const errors = validate(doc, name, r as unknown as Draft<RecordOf<K>>, clock.today)
  if (Object.keys(errors).length) throw new InvalidError(errors)
  const back = { ...r, updatedAt: clock.now, history: [...r.history, step(clock, 'restauration')] }
  return { ...doc, [name]: (doc[name] as Base[]).map((x) => (x.id === id ? back : x)) }
}

export function setSettings(doc: Doc, patch: Partial<Settings>): Doc {
  const s = { ...doc.settings, ...patch }
  const between = (n: number, a: number, b: number) => Number.isInteger(n) && n >= a && n <= b
  if (!between(s.staleDays, 1, 365) || !between(s.alertDays, 0, 60) || !between(s.lockMinutes, 1, 60))
    throw new InvalidError({ _: 'Réglage hors limites.' })
  try { new Date().toLocaleString('fr', { timeZone: s.timezone }) } catch { throw new InvalidError({ timezone: 'Fuseau inconnu.' }) }
  return { ...doc, settings: s }
}

export type PayMode = 'payee' | 'partielle' | 'impayee'
export interface PayInput { date: ISODate; accountId: string; amount: number; accountAmount: number; method: string }
/**
 * Paiements après saisie du formulaire. Avec zéro ou un paiement, le formulaire le pilote en gardant
 * son identifiant : corriger un montant remplace le débit, il ne s'en ajoute jamais un second.
 * Avec plusieurs paiements, le formulaire n'y touche pas.
 */
export function paymentsFor(existing: Payment[], mode: PayMode, amount: number, p: PayInput, sameCurrency: boolean): Payment[] {
  if (existing.length > 1) return existing
  if (mode === 'impayee') return []
  const part = mode === 'payee' ? amount : p.amount
  return [{ id: existing[0]?.id ?? crypto.randomUUID(), date: p.date, accountId: p.accountId, method: p.method,
    amount: part, accountAmount: sameCurrency ? part : p.accountAmount }]
}
/** Allège l'historique : la création et les `keep` dernières étapes restent. Aucun montant ni solde n'en dépend. */
export function trimHistory(doc: Doc, before: string, keep = 3): { doc: Doc; removed: number } {
  let removed = 0
  const next = { ...doc } as unknown as Record<string, unknown>
  for (const [name, list] of Object.entries(doc)) if (Array.isArray(list)) next[name] = (list as Base[]).map((x) => {
    const kept = x.history.filter((h, i) => i === 0 || i >= x.history.length - keep || h.at >= before)
    if (kept.length === x.history.length) return x
    removed += x.history.length - kept.length
    return { ...x, history: kept }
  })
  return { doc: removed ? (next as unknown as Doc) : doc, removed }
}
export const isLiquid = (doc: Doc, id: string) => LIQUID.includes(doc.accounts.find((a) => a.id === id)?.type ?? 'banque')
export type { Currency }
