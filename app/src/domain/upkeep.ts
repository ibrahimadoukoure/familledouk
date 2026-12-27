/**
 * Mises à jour que l'application fait seule à l'ouverture ou au changement de jour.
 * Chacune est idempotente, signalée à l'utilisateur, et ne revient jamais sur un choix déjà fait.
 */
import { format } from './money'
import { monthOf, showDate, type ISODate } from './dates'
import { InvalidError, save, setSettings, type Clock } from './commands'
import { FIRST_NAMES } from './defaults'
import { live, SALARY } from './engine'
import { entryFrom, pending, type Planned } from './recurring'
import { addHealth, awaitsHealth, HEALTH_START } from './start'
import type { Doc } from './types'

const plainName = (m: { id: string; name: string }) => FIRST_NAMES.find((n) => n.id === m.id && n.was === m.name)
export const awaitsNames = (doc: Doc) => !doc.settings.namesStart && live(doc.members).some(plainName)

/** Une seule fois : « Monsieur » et « Madame » reçoivent le nom choisi. Un nom déjà personnalisé n'est pas touché. */
export function addNames(doc: Doc, clock: Clock): Doc {
  if (!awaitsNames(doc)) return doc
  let next = doc
  for (const m of live(doc.members)) {
    const n = plainName(m)
    if (!n) continue
    next = save(next, 'members', { ...m, name: n.name }, clock)
    for (const r of live(next.recurring)) if (r.memberId === m.id && r.title === 'Salaire ' + n.was) next = save(next, 'recurring', { ...r, title: 'Salaire ' + n.name }, clock)
  }
  return setSettings(next, { namesStart: true })
}

/**
 * Revenus réguliers à compter comme reçus : date de paie arrivée, réception automatique demandée avant cette date.
 * Une échéance déjà enregistrée, ignorée ou annulée (corbeille comprise) n'est jamais recréée.
 * Si la même personne a déjà un revenu saisi à la main dans ce poste ce mois-ci, l'échéance reste à confirmer, pour ne rien compter deux fois.
 */
export function dueIncomes(doc: Doc, today: ISODate): Planned[] {
  const auto = doc.recurring.filter((r) => r.auto && r.kind === 'revenu')
  if (!auto.length) return []
  const seen = new Set(doc.entries.filter((e) => e.recurringId).map((e) => e.recurringId + '|' + e.occurrence))
  return auto.flatMap((r) => pending({ ...doc, recurring: [r] }, r.auto! > r.start ? r.auto! : r.start, today))
    .filter(({ recurring: r, date }) => !seen.has(r.id + '|' + date)
      && live(doc.accounts).some((a) => a.id === r.accountId && a.currency === r.currency && !a.archived && a.openingDate <= date)
      && !live(doc.entries).some((e) => e.kind === 'revenu' && !e.recurringId && e.categoryId === r.categoryId && e.memberId === r.memberId && e.currency === r.currency && monthOf(e.date) === monthOf(date)))
}

export function receiveIncomes(doc: Doc, clock: Clock): { doc: Doc; notes: string[] } {
  const notes: string[] = []
  let next = doc
  for (const o of dueIncomes(doc, clock.today)) {
    const r = o.recurring, batch = crypto.randomUUID()
    try {
      next = save(next, 'entries', { ...entryFrom(o), quick: batch, note: 'Compté automatiquement à la date de paie.',
        payments: [{ id: crypto.randomUUID(), date: o.date, accountId: r.accountId, amount: o.amount, accountAmount: o.amount, method: r.method || 'Virement', quick: batch }] }, clock)
      notes.push(`${r.title} : ${format(o.amount, r.currency)} comptés comme reçus le ${showDate(o.date)} sur ${doc.accounts.find((a) => a.id === r.accountId)!.name}.`)
    } catch (e) { if (!(e instanceof InvalidError)) throw e }
  }
  return { doc: next, notes }
}

/** Salaires qui reviennent chaque mois, mais dont la réception attend encore une confirmation. */
export const manualSalaries = (doc: Doc) => live(doc.recurring).filter((r) => r.kind === 'revenu' && r.categoryId === SALARY && !r.archived && !r.auto)
/** Les compte comme reçus chaque mois, à partir d'aujourd'hui : une paie passée et non confirmée n'est pas ajoutée d'office. */
export const autoSalaries = (doc: Doc, clock: Clock): Doc => manualSalaries(doc).reduce((d, r) => save(d, 'recurring', { ...r, auto: clock.today }, clock), doc)

export const awaitsUpkeep = (doc: Doc, today: ISODate) => awaitsHealth(doc) || awaitsNames(doc) || dueIncomes(doc, today).length > 0

export function upkeep(doc: Doc, clock: Clock): { doc: Doc; notes: string[] } {
  const health = addHealth(doc, clock), named = addNames(health.doc, clock), paid = receiveIncomes(named, clock)
  return { doc: paid.doc, notes: [
    ...(health.added ? [`Santé : ${format(HEALTH_START, 'XOF')} par mois ajoutés aux dépenses prévues. Modifiez ou retirez ce montant dans Budget, votre choix sera gardé.`] : []),
    ...paid.notes, ...(paid.notes.length ? ['Si l’argent n’est pas arrivé, décochez la ligne dans « Mon mois ».'] : [])] }
}
