import { addDays, daysBetween, lastDay, monthOf, shiftDate, type ISODate } from './dates'
import { SALARY } from './defaults'
import { isUnused } from './unused'
import type { Doc, Entry, Recurring } from './types'

const step = (r: Pick<Recurring, 'frequency' | 'every' | 'unit'>): { days?: number; months?: number } => {
  switch (r.frequency) {
    case 'hebdo': return { days: 7 }
    case 'mensuel': return { months: 1 }
    case 'trimestriel': return { months: 3 }
    case 'annuel': return { months: 12 }
    case 'perso': return r.unit === 'jours' ? { days: r.every } : { months: r.every }
  }
}

/** Échéances théoriques entre deux dates incluses, calculées depuis la date de début (le 31 reste ancré au 31). */
export function occurrences(r: Recurring, from: ISODate, to: ISODate): ISODate[] {
  const s = step(r)
  const end = r.end && r.end < to ? r.end : to
  const out: ISODate[] = []
  for (let i = 0; i < 20_000; i++) {
    const d = s.days ? addDays(r.start, i * s.days) : shiftDate(r.start, i * s.months!)
    if (d > end) break
    if (d >= from) out.push(d)
  }
  return out
}

/** Montant prévu à une date : un changement de tarif ne réévalue pas les échéances qui le précèdent. */
export const amountAt = (r: Pick<Recurring, 'amount' | 'former'>, date: ISODate): number => r.former?.find((x) => date < x.until)?.amount ?? r.amount
/** Total prévu entre deux dates, échéances ignorées exclues. */
export const plannedSum = (r: Recurring, from: ISODate, to: ISODate): number => occurrences(r, from, to).filter((d) => !r.skipped.includes(d)).reduce((n, d) => n + amountAt(r, d), 0)
/** Champs à enregistrer pour appliquer `amount` à partir du jour `from`. Avant la première échéance, le nouveau montant vaut pour toutes. */
export function changeAmount(r: Pick<Recurring, 'amount' | 'former' | 'start'>, amount: number, from: ISODate): { amount: number; former?: Recurring['former'] } {
  if (amount === r.amount && !r.former) return { amount }
  const kept = from <= r.start ? [] : [...(r.former ?? []).filter((x) => x.until < from), { until: from, amount: amountAt(r, addDays(from, -1)) }]
  while (kept.length && kept.at(-1)!.amount === amount) kept.pop()
  return kept.length || r.former ? { amount, former: kept } : { amount }
}

export interface Planned { recurring: Recurring; date: ISODate; amount: number }

/**
 * Échéances de salaire déjà honorées par une paie enregistrée sans leur être rattachée : saisie à la main avant le revenu régulier,
 * ou liée à un revenu régulier archivé puis recréé. Sans cela, le même salaire serait à la fois reçu et encore attendu.
 * Une paie honore une seule échéance de son mois, la plus proche. Une prime de moins de la moitié du salaire n'en honore aucune.
 */
function honoured(doc: Doc, done: ReadonlySet<string>): Set<string> {
  const salaries = doc.recurring.filter((r) => !r.deletedAt && !r.archived && r.kind === 'revenu' && r.categoryId === SALARY), out = new Set<string>()
  if (!salaries.length) return out
  const active = new Set(salaries.map((r) => r.id)), dateOf = (e: Entry) => e.payments[0]?.date ?? e.due ?? e.date
  const loose = doc.entries.filter((e) => !e.deletedAt && e.kind === 'revenu' && e.categoryId === SALARY && !(e.recurringId && active.has(e.recurringId)))
    .sort((a, b) => dateOf(a).localeCompare(dateOf(b)) || a.id.localeCompare(b.id))
  for (const e of loose) {
    const day = dateOf(e), month = monthOf(day)
    const near = salaries.filter((r) => r.memberId === e.memberId && r.currency === e.currency)
      .flatMap((r) => occurrences(r, month + '-01', lastDay(month)).filter((d) => !r.skipped.includes(d) && e.amount * 2 >= amountAt(r, d)).map((d) => ({ key: r.id + '|' + d, gap: Math.abs(daysBetween(day, d)) })))
      .filter((o) => !done.has(o.key) && !out.has(o.key)).sort((a, b) => a.gap - b.gap || a.key.localeCompare(b.key))[0]
    if (near) out.add(near.key)
  }
  return out
}

/** Échéances ni enregistrées, ni ignorées, ni déjà honorées. Ce sont des prévisions : elles ne touchent aucun solde. `only` : ces récurrences seulement. */
export function pending(doc: Doc, from: ISODate, to: ISODate, only: Recurring[] = doc.recurring): Planned[] {
  const done = new Set(doc.entries.filter((e) => !e.deletedAt && e.recurringId).map((e) => e.recurringId + '|' + e.occurrence))
  const paid = honoured(doc, done)
  return only
    .filter((r) => !r.deletedAt && !r.archived)
    .flatMap((r) => occurrences(r, from, to)
      .filter((d) => !r.skipped.includes(d) && !done.has(r.id + '|' + d) && !paid.has(r.id + '|' + d) && !(r.kind === 'depense' && isUnused(doc, r.categoryId, r.currency, d)))
      .map((date) => ({ recurring: r, date, amount: amountAt(r, date) })))
    .sort((a, b) => a.date.localeCompare(b.date))
}

/** Prochaine échéance non traitée, en retard comprise. */
export function nextDue(doc: Doc, r: Recurring, today: ISODate): ISODate | undefined {
  return pending(doc, r.start, shiftDate(today, 60), [r])[0]?.date
}

/** Prépare la facture d'une échéance. Aucun paiement n'est créé ici. */
export function entryFrom(p: Planned): Omit<Entry, 'id' | 'createdAt' | 'updatedAt' | 'history'> {
  const r = p.recurring
  return {
    kind: r.kind, title: r.title, amount: p.amount, currency: r.currency, categoryId: r.categoryId, memberId: r.memberId,
    date: p.date, due: p.date, nature: r.nature, obligatory: r.obligatory, unplanned: false, payments: [], note: '',
    recurringId: r.id, occurrence: p.date, expected: p.amount,
  }
}
