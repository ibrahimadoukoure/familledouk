/**
 * « Pouvons-nous nous permettre cette dépense ? » Calcul pur : rien n'est écrit, aucune donnée ne change.
 * Ce qui est réellement sur les comptes compte seul comme disponible. Les revenus attendus n'entrent que dans la fin de mois, annoncée comme estimation.
 */
import { format, type Currency } from './money'
import { addMonths, lastDay, monthOf, showDate, showMonth, type ISODate } from './dates'
import { isUnused, LIQUID } from './defaults'
import { balance, live } from './engine'
import { dues } from './commitments'
import { envelopeOf, openLeft, quickView } from './quick'
import { pending } from './recurring'
import { pilot } from './pilot'
import { spendable } from './savings'
import type { Doc } from './types'

export interface Ask { amount: number; date: ISODate; accountId: string; /** Poste qui la prévoyait déjà, s'il y en a un. */ categoryId?: string }
export type Verdict = 'oui' | 'prudence' | 'non'
export interface Answer {
  currency: Currency; verdict: Verdict; title: string; reasons: string[]
  account: { name: string; before: number; after: number; saving: boolean; unused: boolean }
  /** Part déjà prévue par le poste : elle ne retire rien d'autre au mois. */
  covered: number
  commitments: { before: number; after: number; short: number }
  saving: { balance: number; after: number; goal: number | null; net: number; left: number; short: number }
  daily: { before: number; after: number; days: number } | null
  end: { before: number; after: number; risk: 'faible' | 'à surveiller' | 'élevé'; month: string; estimate: true }
  most: number
}

export function canAfford(doc: Doc, x: Ask, today: ISODate): Answer | null {
  const a = live(doc.accounts).find((y) => y.id === x.accountId), now = monthOf(today), month = monthOf(x.date)
  if (!a || a.currency !== doc.settings.displayCurrency || !Number.isSafeInteger(x.amount) || x.amount <= 0 || x.date < today) return null
  const p = pilot(doc, now, today), f = (n: number) => format(n, p.currency), saving = !LIQUID.includes(a.type), unused = isUnused(a), ahead = month > now
  const held = saving ? spendable(doc, a.id, today, today) : balance(doc, a, today)
  const line = x.categoryId ? envelopeOf(doc, x.categoryId, month, today) : null, covered = line && line.planned > 0 ? Math.min(x.amount, openLeft(line)) : 0, extra = x.amount - covered
  // Payée par l'épargne, la dépense laisse intact l'argent des comptes courants. Le poste qui la prévoyait, lui, est libéré.
  const out = saving ? -covered : extra
  // Mois à venir : chaque mois jusque-là apporte ses revenus prévus et prend son budget. C'est une estimation.
  let end = p.end!, free = p.free, savingLeft = p.savingLeft
  if (ahead) for (let m = addMonths(now, 1); m <= month; m = addMonths(m, 1)) { const v = quickView(doc, m, today); end += v.forecast ?? v.awaited }
  if (ahead) { free = Math.min(free, end); savingLeft = p.savingLeft }
  const endAfter = end - out, most = Math.max(0, saving ? held : Math.min(held, free - savingLeft)), freeAfter = free - out, covers = Math.max(0, -freeAfter)
  const goal = p.savings.goal, fromSaving = saving && !unused ? x.amount : 0, net = p.savings.net - fromSaving, pocketed = p.savings.closing - fromSaving, left = goal === null ? 0 : Math.max(0, goal - net)
  const shortSaving = unused ? 0 : saving ? left : Math.max(0, Math.min(savingLeft, savingLeft - Math.max(0, freeAfter)))
  const cushion = Math.round(p.revised / 10), risk = endAfter < 0 ? 'élevé' : endAfter < cushion ? 'à surveiller' : 'faible'
  // Argent attendu sur les comptes le jour dit : ce qui est dû d'ici là est déjà parti, ce qui est attendu d'ici là est peut-être arrivé.
  const before = dues(doc, now, today, p.currency, x.date < lastDay(now) ? x.date : lastDay(now)).filter((d) => d.date <= x.date && x.date > today).reduce((n, d) => n + d.amount, 0), coming = pending(doc, today, x.date).filter((o) => o.recurring.kind === 'revenu' && o.recurring.currency === p.currency).reduce((n, o) => n + o.amount, 0)
  const reasons: string[] = []
  const lacking = x.amount > held, waits = lacking && !saving && x.amount <= held + coming - before && x.date > today
  if (lacking) reasons.push(waits ? `« ${a.name} » contient ${f(held)} aujourd’hui : la dépense dépend des ${f(coming)} attendus d’ici le ${showDate(x.date)}.` : `« ${a.name} » contient ${f(held)} : il manque ${f(x.amount - held)}.`)
  if (!saving && covers > 0) reasons.push(free < 0 ? `L’argent présent ne couvre déjà pas tout ce qui reste à payer ; il manquerait ${f(covers)}.` : `Il manquerait ${f(covers)} pour les ${f(p.commitments - covered)} encore à payer.`)
  else if (!saving) reasons.push(`Les ${f(p.commitments - covered)} encore à payer restent couverts.`)
  if (goal !== null && shortSaving > 0) reasons.push(saving ? `L’épargne nette du mois passerait à ${f(net)} pour un objectif de ${f(goal)}.` : `L’objectif d’épargne perdrait ${f(shortSaving)}.`)
  if (saving) reasons.push(`Il resterait ${f(held - x.amount)} sur « ${a.name} ». Un retrait se justifie et peut se reconstituer.`)
  if (endAfter < 0) reasons.push(`Fin ${ahead ? 'de ' + showMonth(month).toLowerCase() : 'de mois'} estimée à ${f(endAfter)}.`)
  const verdict: Verdict = (lacking && !waits) || endAfter < 0 ? 'non' : waits || covers > 0 || shortSaving > 0 || risk !== 'faible' ? 'prudence' : 'oui'
  const days = p.days, room = p.cash - p.musts - p.savingLeft, paid = ahead || !days ? null : { before: Math.max(0, Math.floor(room / days)), after: Math.max(0, Math.floor((room - (saving ? 0 : line?.fixed ? extra : x.amount)) / days)), days }
  return { currency: p.currency, verdict, covered, most, reasons,
    title: verdict === 'oui' ? `Oui : ${f(x.amount)} sont possibles.` : verdict === 'prudence' ? `Possible, avec prudence.` : `Non, pas dans ces conditions.`,
    account: { name: a.name, before: held, after: held - x.amount, saving, unused }, commitments: { before: p.commitments, after: p.commitments - covered, short: saving ? 0 : covers },
    saving: { balance: p.savings.closing, after: pocketed, goal, net, left, short: shortSaving }, daily: paid, end: { before: end, after: endAfter, risk, month, estimate: true } }
}
