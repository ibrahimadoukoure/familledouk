/**
 * Rapprochement : le solde calculé face au solde réellement lu sur le compte, à une date.
 * Un relevé ne change aucun solde. L'écart se recalcule toujours : l'opération oubliée, saisie ensuite, le fait disparaître d'elle-même.
 * Seul un ajustement voulu et motivé le solde autrement ; aucune dépense n'est jamais inventée.
 */
import { format, sum, type Currency } from './money'
import { addDays, daysBetween, lastDay, monthOf, showDate, type ISODate, type Month } from './dates'
import { InvalidError, save, type Clock } from './commands'
import { LIQUID } from './defaults'
import { balance, live, movements } from './engine'
import { dues } from './commitments'
import { pending } from './recurring'
import type { Account, Adjustment, BalanceCheck, Doc } from './types'

/** Un relevé par compte et par jour : le corriger garde l'ancien dans l'historique de la fiche. */
export function recordCheck(doc: Doc, x: { accountId: string; date: ISODate; real: number; note: string }, clock: Clock): Doc {
  const a = live(doc.accounts).find((y) => y.id === x.accountId)
  if (!a) throw new InvalidError({ accountId: 'Choisissez un compte.' })
  return save(doc, 'checks', { id: `releve-${x.accountId}-${x.date}`, accountId: x.accountId, date: x.date, real: x.real, expected: balance(doc, a, x.date), note: x.note.trim() }, clock)
}
export const gapOf = (doc: Doc, c: BalanceCheck): number => { const a = doc.accounts.find((x) => x.id === c.accountId); return a ? c.real - balance(doc, a, c.date) : 0 }
/** Solde l'écart par un ajustement daté du relevé. Le motif est obligatoire et la fiche garde sa trace. */
export function adjustCheck(doc: Doc, id: string, reason: string, clock: Clock): Doc {
  const c = live(doc.checks).find((x) => x.id === id), gap = c ? gapOf(doc, c) : 0
  if (!c || !gap) throw new InvalidError({ _: 'Il n’y a plus d’écart à ajuster.' })
  if (!reason.trim()) throw new InvalidError({ reason: 'Indiquez le motif de l’ajustement.' })
  return save(doc, 'adjustments', { accountId: c.accountId, date: c.date, amount: gap, reason: reason.trim() }, clock)
}

export interface CheckRow { account: Account; check: BalanceCheck | null; expected: number; gap: number; state: 'à vérifier' | 'juste' | 'écart'; adjusted: number }
export interface CheckView {
  rows: CheckRow[]
  /** Écart net et somme des écarts sans signe : deux erreurs opposées ne doivent pas sembler justes. */
  net: number; unexplained: number; currency: Currency
  checked: number; done: boolean; adjustments: Adjustment[]
  others: { currency: Currency; net: number; unexplained: number }[]
}
export function checkView(doc: Doc, month: Month, today: ISODate): CheckView {
  const currency = doc.settings.displayCurrency, end = lastDay(month) < today ? lastDay(month) : today
  const adjustments = live(doc.adjustments).filter((a) => monthOf(a.date) === month)
  const rows = live(doc.accounts).filter((a) => (LIQUID.includes(a.type) || a.type === 'epargne') && !a.archived && a.openingDate <= end).map((account): CheckRow => {
    const check = live(doc.checks).filter((c) => c.accountId === account.id && monthOf(c.date) === month).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null, gap = check ? gapOf(doc, check) : 0
    return { account, check, expected: balance(doc, account, check?.date ?? end), gap, state: !check ? 'à vérifier' : gap ? 'écart' : 'juste', adjusted: sum(adjustments.filter((a) => a.accountId === account.id).map((a) => a.amount)) }
  })
  const of = (c: Currency) => rows.filter((r) => r.account.currency === c), tot = (c: Currency) => ({ net: sum(of(c).map((r) => r.gap)), unexplained: sum(of(c).map((r) => Math.abs(r.gap))) })
  const main = rows.filter((r) => LIQUID.includes(r.account.type))
  return { rows, ...tot(currency), currency, checked: rows.filter((r) => r.check).length, done: main.length > 0 && main.every((r) => r.check) && rows.every((r) => !r.gap), adjustments,
    others: [...new Set(rows.map((r) => r.account.currency))].filter((c) => c !== currency).map((c) => ({ currency: c, ...tot(c) })) }
}

export interface Hint { key: string; text: string; /** Fiche à ouvrir, s'il y en a une. */ ref?: string; due?: string }
/** Pistes pour retrouver l'origine d'un écart, de la plus précise à la plus large. Ce sont des questions, rien n'est corrigé d'office. */
export function hints(doc: Doc, c: BalanceCheck, today: ISODate): Hint[] {
  const a = doc.accounts.find((x) => x.id === c.accountId), gap = gapOf(doc, c)
  if (!a || !gap) return []
  const size = Math.abs(gap), f = (n: number) => format(n, a.currency), out: Hint[] = [], month = monthOf(c.date), near = (d: ISODate, n = 20) => Math.abs(daysBetween(d, c.date)) <= n
  if (gap < 0) for (const d of dues(doc, month, today, a.currency)) if (d.amount === size) out.push({ key: 'due' + d.key, text: `« ${d.title} » (${f(size)}) est encore à payer : l’avez-vous déjà réglée ?`, due: d.key })
  if (gap > 0) for (const p of pending(doc, addDays(c.date, -40), c.date).filter((x) => x.recurring.kind === 'revenu' && x.amount === size && x.recurring.currency === a.currency)) out.push({ key: 'rev' + p.recurring.id + p.date, text: `« ${p.recurring.title} » (${f(size)}), attendu le ${showDate(p.date)}, est-il arrivé ?`, due: p.recurring.id + '|' + p.date })
  // Écart inverse sur un autre compte : un passage d'un compte à l'autre n'a pas été noté.
  for (const o of live(doc.checks)) { const b = doc.accounts.find((x) => x.id === o.accountId); if (b && b.id !== a.id && b.currency === a.currency && near(o.date, 7) && gapOf(doc, o) === -gap) out.push({ key: 'vir' + o.id, text: `« ${b.name} » a l’écart inverse : un virement ou un retrait d’espèces de ${f(size)} entre les deux comptes n’a sans doute pas été noté.` }) }
  // La bonne somme, mais sur le mauvais compte.
  for (const e of live(doc.entries)) for (const p of e.payments) if (p.accountId !== a.id && p.accountAmount === size && near(p.date) && p.date <= c.date && (e.kind === 'depense') === gap < 0) out.push({ key: 'cpt' + p.id, text: `« ${e.title} », ${f(size)} le ${showDate(p.date)}, est noté sur « ${doc.accounts.find((x) => x.id === p.accountId)?.name} ». Est-il passé par ce compte ?`, ref: e.id })
  const mine = movements(doc, a.id).filter((m) => m.date <= c.date && near(m.date, 45))
  const seen = new Set<string>()
  for (const m of mine) for (const o of mine) if (m !== o && m.amount === o.amount && m.amount === -gap && Math.abs(daysBetween(m.date, o.date)) <= 3) { const k = [m.ref, o.ref].sort().join(); if (!seen.has(k)) { seen.add(k); out.push({ key: 'dbl' + k, text: `${m.label} : deux mouvements identiques de ${f(size)} à peu de jours. L’un des deux est-il en double ?`, ref: m.ref }) } }
  for (const m of mine) {
    if (Math.abs(m.amount) * 2 === size && Math.sign(m.amount) === -Math.sign(gap)) out.push({ key: 'sens' + m.ref, text: `« ${m.label} » (${f(Math.abs(m.amount))}) a peut-être été noté dans le mauvais sens.`, ref: m.ref })
    const swapped = size % 9 === 0 && size >= 9 && transposed(Math.abs(m.amount), Math.abs(m.amount) + (m.amount < 0 ? -gap : gap))
    if (swapped) out.push({ key: 'inv' + m.ref, text: `« ${m.label} » : ${f(Math.abs(m.amount))} au lieu de ${f(Math.abs(m.amount) + (m.amount < 0 ? -gap : gap))} ? Deux chiffres semblent inversés.`, ref: m.ref })
  }
  return out.filter((h, i) => out.findIndex((x) => x.key === h.key) === i).slice(0, 6)
}
/** Vrai si les deux montants ne diffèrent que par l'échange de deux chiffres voisins. */
function transposed(a: number, b: number): boolean {
  const x = String(a), y = String(b)
  if (b <= 0 || x.length !== y.length) return false
  const d = [...x].flatMap((ch, i) => (ch === y[i] ? [] : [i]))
  return d.length === 2 && d[1]! - d[0]! === 1 && x[d[0]!] === y[d[1]!] && x[d[1]!] === y[d[0]!]
}
