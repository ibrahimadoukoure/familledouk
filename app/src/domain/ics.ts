/** Échéances vers l'agenda du téléphone, au format iCalendar. Les rappels viennent alors de l'agenda, application fermée. */
import { addDays, addMonths, lastDay, monthOf, type ISODate } from './dates'
import { debtDues } from './debts'
import { dueOf, live, remaining } from './engine'
import { format, type Currency } from './money'
import { pending } from './recurring'
import type { Doc } from './types'

export interface Reminder { uid: string; date: ISODate; title: string; amount: number; currency: Currency }
/** Dépenses à payer d'aujourd'hui à la fin du troisième mois : factures, charges régulières, dettes et cotisations. */
export function reminders(doc: Doc, today: ISODate): Reminder[] {
  const end = lastDay(addMonths(monthOf(today), 2))
  return [
    ...live(doc.entries).filter((e) => e.kind === 'depense' && remaining(e) > 0 && dueOf(e) >= today && dueOf(e) <= end).map((e) => ({ uid: e.id, date: dueOf(e), title: e.title, amount: remaining(e), currency: e.currency })),
    ...pending(doc, today, end).filter((p) => p.recurring.kind === 'depense').map((p) => ({ uid: p.recurring.id + '-' + p.date, date: p.date, title: p.recurring.title, amount: p.amount, currency: p.recurring.currency })),
    ...debtDues(doc, end).filter((x) => x.date >= today).map((x) => ({ uid: x.debt.id + '-' + x.date, date: x.date, title: x.debt.name, amount: x.amount, currency: x.debt.currency })),
  ].sort((a, b) => a.date.localeCompare(b.date))
}

const escape = (s: string) => s.replace(/[\\;,]/g, (c) => '\\' + c).replace(/\s*\r?\n\s*/g, ' ')
/** Une ligne iCalendar ne dépasse pas 75 octets ; la suite commence par une espace. */
function fold(line: string): string {
  const size = (s: string) => new TextEncoder().encode(s).length, out: string[] = []
  let part = ''
  for (const c of line) { if (size(part + c) > (out.length ? 74 : 75)) { out.push(part); part = '' } part += c }
  return [...out, part].join('\r\n ')
}
/** `amounts` : écrit les montants dans l'agenda, souvent copié chez Apple ou Google. Absents par défaut. */
export function toIcs(list: Reminder[], now: string, amounts = false): string {
  const day = (d: ISODate) => d.replace(/-/g, ''), stamp = now.replace(/[-:]|\.\d+/g, '')
  const events = list.flatMap((r) => ['BEGIN:VEVENT', `UID:${r.uid}@douk-family`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day(r.date)}`, `DTEND;VALUE=DATE:${day(addDays(r.date, 1))}`,
    'SUMMARY:' + escape(`À payer : ${r.title}${amounts ? `, ${format(r.amount, r.currency)}` : ''}`), 'TRANSP:TRANSPARENT',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + escape(`À payer : ${r.title}`), 'TRIGGER:-PT15H', 'END:VALARM', 'END:VEVENT'])
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Douk Family//FR', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'
}
