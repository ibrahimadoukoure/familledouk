/**
 * Fin de mois au rythme réel des dépenses. Trois parts, jamais mélangées :
 * ce qui est payé, ce qui est connu et reste à payer, et les dépenses courantes à venir au rythme constaté.
 */
import { format, sum, type Currency } from './money'
import { addMonths, daysBetween, lastDay, monthOf, type ISODate } from './dates'
import { findBudget } from './budget'
import { flows, type Flow } from './engine'
import { openLeft, quickView } from './quick'
import { dues } from './commitments'
import type { Doc } from './types'

/** Poids des habitudes, en jours : au 7e jour, le mois en cours et les mois passés comptent autant. */
const PRIOR = 7
/** En deçà, sans historique, un rythme n'aurait pas de sens. */
const MIN_DAYS = 5, MIN_PURCHASES = 3
/** Un mois passé ne décrit des habitudes que s'il compte au moins trois achats, sur deux jours différents. */
const telling = (l: Flow[]) => l.length >= MIN_PURCHASES && new Set(l.map((f) => f.date)).size >= 2

export interface Forecast {
  currency: Currency; elapsed: number; rest: number
  spent: number
  /** Factures ouvertes, échéances prévues et charges fixes du budget pas encore payées. */
  committed: number
  /** Part de `committed` dont la date est déjà passée. */
  late: number
  /** Dépenses courantes : déjà payées ce mois, payées à la même date les mois passés, payées ensuite les mois passés. Null avec moins de deux mois. */
  now: number; before: number | null; after: number | null
  /** Dépenses courantes attendues d'ici la fin du mois. */
  coming: number
  /** Achats inhabituels déjà payés : comptés une fois, sans être prolongés. */
  oneOff: { title: string; amount: number }[]
  total: number; low: number | null; high: number | null
  budget: number | null; income: number; transfers: number
  /** Revenus retenus, moins ce qui est parti à l'épargne et le total prévu. */
  left: number
}
export type ForecastResult = { ok: true; f: Forecast } | { ok: false; why: string; spent: number; committed: number; late: number }

/** Dépense courante : variable, sans échéance récurrente et non déclarée imprévue. */
function everyday(doc: Doc, currency: Currency) {
  const entries = new Map(doc.entries.map((e) => [e.id, e])), cats = new Map(doc.categories.map((c) => [c.id, c]))
  return flows(doc).filter((f) => { const e = entries.get(f.ref); return f.kind === 'depense' && f.currency === currency && f.nature === 'variable' && !e?.unplanned && !e?.recurringId && cats.get(f.categoryId)?.nature !== 'fixe' })
}
/**
 * Un achat courant devient exceptionnel s'il pèse plus du quart des dépenses courantes du mois et plus de trois fois l'achat médian,
 * avec au moins cinq achats, sauf si le même poste a déjà connu un achat comparable : les grosses courses mensuelles restent dans le rythme.
 */
function exceptional(list: Flow[], all: Flow[]): Set<Flow> {
  const a = list.filter((f) => f.amount > 0).map((f) => f.amount).sort((x, y) => x - y)
  if (a.length < 5) return new Set()
  const median = a[Math.floor((a.length - 1) / 2)]!, total = sum(a)
  return new Set(list.filter((f) => f.amount > median * 3 && f.amount * 4 > total && !all.some((x) => x.ref !== f.ref && x.categoryId === f.categoryId && x.amount * 3 >= f.amount * 2)))
}

export function monthEnd(doc: Doc, today: ISODate): ForecastResult {
  const month = monthOf(today), currency = doc.settings.displayCurrency, v = quickView(doc, month, today), end = lastDay(month)
  const elapsed = Number(today.slice(8)), rest = daysBetween(today, end), all = everyday(doc, currency)
  const mine = all.filter((f) => monthOf(f.date) === month && f.date <= today), odd = exceptional(mine, all), steady = sum(mine.filter((f) => !odd.has(f)).map((f) => f.amount))
  // Les grosses courses tombent souvent au même moment du mois : on compare à la même date, au lieu de prolonger une moyenne par jour.
  const past = [1, 2, 3].map((n) => addMonths(month, -n)).flatMap((m) => {
    const l = all.filter((f) => monthOf(f.date) === m), skip = exceptional(l, all), day = (f: Flow) => Number(f.date.slice(8)), t = (g: Flow[]) => sum(g.filter((f) => !skip.has(f)).map((f) => f.amount))
    return t(l) > 0 && telling(l.filter((f) => f.amount > 0)) ? [{ before: t(l.filter((f) => day(f) <= elapsed)), after: rest ? t(l.filter((f) => day(f) > elapsed)) : 0 }] : []
  })
  const mean = (k: 'before' | 'after') => Math.max(0, past.reduce((n, p) => n + p[k], 0) / past.length), profile = past.length >= 2
  // Dû et prévu, retards compris, puis complété par les enveloppes fixes que rien n'annonce encore.
  const owed = dues(doc, month, today, currency), late = sum(owed.filter((d) => d.date < today).map((d) => d.amount))
  const extra = v.lines.filter((l) => l.fixed).map((l) => Math.max(0, openLeft(l) - (l.due ?? 0)))
  const committed = sum([...owed.map((d) => d.amount), ...extra]), sure = v.spent + committed
  if (!profile && rest > 0 && (elapsed < MIN_DAYS || mine.length < MIN_PURCHASES))
    return { ok: false, spent: v.spent, committed, late, why: `Il faut deux mois passés comptant chacun au moins ${MIN_PURCHASES} dépenses courantes, ou au moins ${MIN_PURCHASES} dépenses courantes sur ${MIN_DAYS} jours ce mois-ci, pour mesurer votre rythme.` }
  const now = Math.max(0, steady), usual = profile ? mean('after') : 0
  // Écart avec les habitudes à la même date, borné du simple au double pour qu'un début de mois atypique ne s'emballe pas.
  const ratio = profile && mean('before') > 0 ? Math.min(2, Math.max(0.5, now / mean('before'))) : 1
  const coming = Math.round(profile ? usual * (1 + ((ratio - 1) * elapsed) / (elapsed + PRIOR)) : (now * rest) / elapsed)

  const total = sure + coming, b = findBudget(doc, month, currency), entries = new Map(doc.entries.map((e) => [e.id, e.title]))
  return { ok: true, f: { currency, elapsed, rest, spent: v.spent, committed, late, now, before: profile ? Math.round(mean('before')) : null, after: profile ? Math.round(usual) : null, coming,
    oneOff: [...odd].map((f) => ({ title: entries.get(f.ref) ?? 'Frais', amount: f.amount })), total,
    low: profile && rest ? sure + Math.round(usual * Math.min(1, ratio)) : null, high: profile && rest ? sure + Math.round(usual * Math.max(1, ratio)) : null,
    budget: b ? sum(b.lines.map((l) => l.revised)) : null, income: v.income, transfers: v.transfers, left: v.income + v.transfers + v.debts - total } }
}
/** Phrase de méthode affichée sous la prévision. */
/** Ce que l'épargne a pris ou rendu aux comptes courants, en toutes lettres. */
export const asideText = (transfers: number, f: (n: number) => string) => (transfers < 0 ? `, une fois ${f(-transfers)} mis de côté` : transfers > 0 ? `, avec ${f(transfers)} repris sur l’épargne` : '')
export function howForecast(f: Forecast): string {
  const m = (n: number) => format(n, f.currency), gap = f.before ? Math.round(((f.now - f.before) * 100) / f.before) : 0
  const why = !f.rest ? 'Le mois se termine aujourd’hui.' : f.before === null || f.after === null ? 'Faute de deux mois passés, le rythme de ce mois est simplement prolongé.'
    : `Les mois passés, elles atteignaient ${m(f.before)} à la même date, puis ${m(f.after)} jusqu’à la fin du mois ; vous en êtes à ${m(f.now)}${Math.abs(gap) >= 1 ? `, soit ${Math.abs(gap)} % de ${gap > 0 ? 'plus' : 'moins'}` : ''}.`
  const odd = f.oneOff.length ? ` Achat${f.oneOff.length > 1 ? 's' : ''} exceptionnel${f.oneOff.length > 1 ? 's' : ''} non prolongé${f.oneOff.length > 1 ? 's' : ''} : ${f.oneOff.map((x) => `${x.title} ${m(x.amount)}`).join(', ')}.` : ''
  return `Déjà payé ${m(f.spent)}, charges connues à venir ${m(f.committed)}${f.late ? `, dont ${m(f.late)} en retard` : ''}, dépenses courantes à venir ${m(f.coming)}. ${why}${odd}`
}
