/** Contrôle d'intégrité d'un document lu depuis une sauvegarde ou le stockage. Refuse tout ce qui fausserait un calcul. */
import { isDate, isMonth } from './dates'
import { FEES_CATEGORY } from './defaults'
import { paidAmount, refundedAmount } from './engine'
import { parseRate } from './money'
import type { Base, CollectionName, Doc } from './types'

const NAMES: CollectionName[] = ['members', 'accounts', 'categories', 'entries', 'recurring', 'transfers', 'adjustments', 'budgets', 'goals', 'rates', 'debts', 'checks', 'reports']

export function checkDoc(input: unknown): Doc {
  const fail = (why: string): never => { throw new Error('Données incohérentes : ' + why) }
  const ok = (cond: unknown, why: string) => { if (!cond) fail(why) }
  const given = input as Doc
  ok(given && typeof given === 'object' && given.schema === 1, 'version inconnue')
  // Un budget écrit avant la 7.0 n'a pas de liste de dettes.
  const d: Doc = given.debts && given.checks && given.reports ? given : { ...given, debts: given.debts ?? [], checks: given.checks ?? [], reports: given.reports ?? [] }
  const text = (...v: unknown[]) => v.every((x) => typeof x === 'string')
  const ids = {} as Record<CollectionName, Set<string>>
  for (const n of NAMES) {
    ok(Array.isArray(d[n]), n)
    ids[n] = new Set()
    for (const x of d[n] as Base[]) {
      ok(x && typeof x.id === 'string' && x.id && !ids[n].has(x.id), n + ' : identifiant absent ou en double')
      ok(typeof x.createdAt === 'string' && typeof x.updatedAt === 'string' && Array.isArray(x.history), n + ' : historique absent')
      ok(x.dispute === undefined || (text(x.dispute?.at) && !!x.dispute.other && typeof x.dispute.other === 'object'), n + ' : désaccord illisible')
      ids[n].add(x.id)
    }
  }
  const int = (n: unknown) => Number.isSafeInteger(n)
  const pos = (n: unknown) => int(n) && (n as number) > 0
  const nat = (n: unknown) => int(n) && (n as number) >= 0
  const cur = (c: unknown) => c === 'XOF' || c === 'CAD'
  const kind = (k: unknown) => k === 'depense' || k === 'revenu'
  const currencies = new Map((d.accounts ?? []).map((a) => [a.id, a.currency])), currencyOf = (id: string) => currencies.get(id)

  for (const m of d.members) ok(text(m.name), 'personne')
  ok(d.members.some((m) => m.common && !m.deletedAt), 'profil commun absent')
  for (const a of d.accounts)
    ok(text(a.name) && cur(a.currency) && int(a.opening) && isDate(a.openingDate) && ids.members.has(a.ownerId)
      && ['banque', 'especes', 'mobile', 'epargne', 'placement'].includes(a.type), 'compte ' + a.name)
  for (const c of d.categories) ok(text(c.name) && kind(c.kind) && (!c.parentId || ids.categories.has(c.parentId)), 'catégorie ' + c.name)
  ok(ids.categories.has(FEES_CATEGORY), 'catégorie de frais absente')
  const occ = new Set<string>()
  for (const e of d.entries) {
    ok(text(e.title, e.note) && kind(e.kind) && pos(e.amount) && cur(e.currency) && isDate(e.date) && (e.due === undefined || isDate(e.due))
      && ids.categories.has(e.categoryId) && ids.members.has(e.memberId) && Array.isArray(e.payments), 'opération ' + e.title)
    for (const p of e.payments)
      ok(pos(p.amount) && pos(p.accountAmount) && isDate(p.date) && ids.accounts.has(p.accountId) && text(p.method)
        && (p.final === undefined || p.final === true) && (p.billed === undefined || pos(p.billed))
        && (currencyOf(p.accountId) !== e.currency || p.amount === p.accountAmount), 'paiement de ' + e.title)
    ok(new Set(e.payments.map((p) => p.id)).size === e.payments.length, 'paiement en double : ' + e.title)
    if (e.refunds !== undefined) {
      ok(Array.isArray(e.refunds) && (e.kind === 'depense' || !e.refunds.length), 'remboursements de ' + e.title)
      for (const p of e.refunds)
        ok(pos(p.amount) && pos(p.accountAmount) && isDate(p.date) && ids.accounts.has(p.accountId) && text(p.method)
          && (currencyOf(p.accountId) !== e.currency || p.amount === p.accountAmount), 'remboursement de ' + e.title)
      ok(refundedAmount(e) <= paidAmount(e), 'remboursement supérieur au paiement : ' + e.title)
    }
    ok(paidAmount(e) <= e.amount, 'paiement supérieur au montant : ' + e.title)
    if (e.recurringId) {
      ok(ids.recurring.has(e.recurringId) && isDate(e.occurrence), 'échéance de ' + e.title)
      const key = e.recurringId + '|' + e.occurrence
      if (!e.deletedAt) { ok(!occ.has(key), 'échéance enregistrée deux fois : ' + e.title); occ.add(key) }
    }
  }
  for (const r of d.recurring)
    ok(text(r.title, r.note) && kind(r.kind) && pos(r.amount) && cur(r.currency) && isDate(r.start) && (r.end === undefined || isDate(r.end))
      && ['hebdo', 'mensuel', 'trimestriel', 'annuel', 'perso'].includes(r.frequency) && Number.isInteger(r.every) && r.every >= 1
      && ids.categories.has(r.categoryId) && ids.members.has(r.memberId) && (!r.accountId || ids.accounts.has(r.accountId))
      && (r.auto === undefined || isDate(r.auto)) && Array.isArray(r.skipped) && r.skipped.every(isDate)
      && (r.former === undefined || (Array.isArray(r.former) && r.former.every((x, i, l) => isDate(x.until) && pos(x.amount) && (!i || l[i - 1]!.until < x.until)))), 'charge récurrente ' + r.title)
  for (const t of d.transfers)
    ok(ids.accounts.has(t.fromId) && ids.accounts.has(t.toId) && t.fromId !== t.toId && isDate(t.date) && (t.salaryId === undefined || text(t.salaryId)) && pos(t.sent) && nat(t.fees) && pos(t.received)
      && (currencyOf(t.fromId) !== currencyOf(t.toId) || t.sent === t.received), 'virement du ' + t.date)
  for (const a of d.adjustments) ok(ids.accounts.has(a.accountId) && isDate(a.date) && int(a.amount) && text(a.reason), 'ajustement')
  const months = new Set<string>()
  for (const b of d.budgets) {
    ok(isMonth(b.month) && cur(b.currency) && nat(b.income?.initial) && nat(b.income?.revised) && Array.isArray(b.lines)
      && b.lines.every((l) => ids.categories.has(l.categoryId) && nat(l.initial) && nat(l.revised)) && (b.unused === undefined || (Array.isArray(b.unused) && b.unused.every((x) => ids.categories.has(x))))
      && (b.closed === undefined || Array.isArray(b.closed?.released)), 'budget ' + b.month)
    ok(!months.has(b.month + b.currency), 'budget en double ' + b.month); months.add(b.month + b.currency)
  }
  for (const g of d.goals) ok(text(g.name) && pos(g.target) && ids.accounts.has(g.accountId) && (g.end === undefined || isMonth(g.end)), 'objectif ' + g.name)
  for (const r of d.rates) ok(isDate(r.date) && parseRate(r.xofPerCad) === r.xofPerCad && text(r.source), 'taux du ' + r.date)
  // Volontairement souple : une dette douteuse ne doit pas empêcher d'ouvrir tout le budget.
  for (const x of d.debts) ok(text(x.name, x.note) && ['dette', 'pret', 'tontine'].includes(x.kind) && cur(x.currency) && nat(x.amount) && (x.share === undefined || (pos(x.share) && isDate(x.first))) && Array.isArray(x.payments)
    && x.payments.every((p) => pos(p.amount) && pos(p.accountAmount) && isDate(p.date) && ids.accounts.has(p.accountId) && (p.way === 'in' || p.way === 'out')), 'dette ' + x.name)
  // Les ajouts de la 8.0 sont contrôlés sans excès : ils éclairent les calculs, ils ne portent aucun solde.
  for (const x of d.checks) ok(ids.accounts.has(x.accountId) && isDate(x.date) && int(x.real) && int(x.expected), 'rapprochement du ' + x.date)
  for (const x of d.reports) ok(isMonth(x.month) && cur(x.currency) && !!x.figures && Object.values(x.figures).every(int) && Array.isArray(x.rows) && Array.isArray(x.watch), 'rapport de ' + x.month)
  for (const t of d.transfers) ok(t.use === undefined || (text(t.use?.reason, t.use?.categoryId, t.use?.destination) && int(t.use.before) && int(t.use.after) && (t.use.rebuildBy === undefined || isDate(t.use.rebuildBy))), 'motif du retrait du ' + t.date)
  for (const e of d.entries) {
    ok(!e.budgetMonth || isMonth(e.budgetMonth), 'mois budgétaire de ' + e.title)
    ok(e.use === undefined || (text(e.use?.reason, e.use?.destination) && int(e.use.before) && int(e.use.after)), 'motif du retrait, ' + e.title)
  }
  for (const b of d.budgets) ok((b.changes === undefined || (Array.isArray(b.changes) && b.changes.every((x) => text(x.id, x.at, x.categoryId, x.reason) && nat(x.from) && nat(x.to)))) && (b.log === undefined || Array.isArray(b.log))
    && (b.saving === undefined || (nat(b.saving?.goal) && nat(b.saving?.planned))) && (b.lineNotes === undefined || (typeof b.lineNotes === 'object' && Object.values(b.lineNotes).every((x) => text(x)))), 'suivi du budget ' + b.month)
  const s = d.settings
  ok(s && cur(s.displayCurrency) && text(s.timezone) && ['historique', 'rapport'].includes(s.valuation)
    && [s.staleDays, s.alertDays, s.lockMinutes].every(int), 'réglages')
  ok(s.healthStart === undefined || s.healthStart === true, 'départ de la santé')
  ok(s.namesStart === undefined || s.namesStart === true, 'noms de départ')
  ok(s.schoolStart === undefined || s.schoolStart === true, 'poste scolaire')
  ok(s.waterStart === undefined || s.waterStart === true, 'lignes de l’eau')
  ok(s.mineralStart === undefined || s.mineralStart === true, 'ligne de l’eau minérale')
  ok(s.paydayStart === undefined || s.paydayStart === true, 'date de paie')
  ok(s.salaryStart === undefined || s.salaryStart === true, 'réception des salaires')
  ok(s.autoSave === undefined || (text(s.autoSave.memberId, s.autoSave.accountId) && isDate(s.autoSave.since)), 'épargne automatique')
  ok(s.coach === undefined || (isDate(s.coach.week) && Array.isArray(s.coach.done) && s.coach.done.every((x: unknown) => text(x))), 'suivi du coach')
  try { new Date().toLocaleString('fr', { timeZone: s.timezone }) } catch { fail('fuseau horaire') }
  const notes = d.monthNotes ?? {}
  ok(typeof notes === 'object' && !Array.isArray(notes) && Object.entries(notes).every(([m, t]) => isMonth(m) && text(t)), 'notes du mois')
  return d
}
