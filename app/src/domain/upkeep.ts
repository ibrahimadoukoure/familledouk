/**
 * Mises à jour que l'application fait seule à l'ouverture ou au changement de jour.
 * Chacune est idempotente, signalée à l'utilisateur, et ne revient jamais sur un choix déjà fait.
 */
import { format } from './money'
import { addDays, isDate, lastDay, monthOf, showDate, type ISODate } from './dates'
import { InvalidError, remove, save, setSettings, type Clock } from './commands'
import { FIRST_NAMES } from './defaults'
import { live, SALARY } from './engine'
import { entryFrom, pending, type Planned } from './recurring'
import { salaryOfTransfer, stopAutoSave } from './savings'
import { awaitsSchool, correctSchool, SCHOOL_AMOUNT } from './school'
import { addHealth, awaitsHealth, HEALTH_START } from './start'
import { addMineral, awaitsMineral, awaitsWater, splitWater, WATER } from './water'
import type { Doc, Entry, Recurring } from './types'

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
  return auto.flatMap((r) => pending(doc, r.auto! > r.start ? r.auto! : r.start, today, [r]))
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
      next = save(next, 'entries', { ...entryFrom(o), quick: batch, note: NOTE,
        payments: [{ id: `paie-${r.id}-${o.date}`, date: o.date, accountId: r.accountId, amount: o.amount, accountAmount: o.amount, method: r.method || 'Virement', quick: batch }] }, clock)
      notes.push(`${r.title} reçu le ${showDate(o.date)} sur ${doc.accounts.find((a) => a.id === r.accountId)!.name}.`)
    } catch (e) { if (!(e instanceof InvalidError)) throw e }
  }
  return { doc: next, notes }
}

export interface AutoPay { entry: Entry; recurring: Recurring; date: ISODate }
/** Salaires de ce mois que l'application a comptés d'elle-même, à la date de paie réglée : personne n'a confirmé leur arrivée. */
export const autoPays = (doc: Doc, today: ISODate): AutoPay[] => live(doc.entries).flatMap((entry) => {
  const p = entry.payments[0], recurring = live(doc.recurring).find((r) => r.id === entry.recurringId && !r.archived)
  return entry.kind === 'revenu' && recurring && entry.payments.length === 1 && p!.id.startsWith('paie-') && p!.date <= today && monthOf(p!.date) === monthOf(today) ? [{ entry, recurring, date: p!.date }] : []
})
/**
 * Corrige la date de paie d'un salaire compté automatiquement, ce mois-ci et les suivants. Date à venir : il redevient attendu et se comptera ce jour-là.
 * Les mois précédents ne changent pas : l'ancienne règle s'arrête et une autre prend la suite.
 */
export function movePayday(doc: Doc, entryId: string, date: ISODate, clock: Clock): Doc {
  const x = autoPays(doc, clock.today).find((y) => y.entry.id === entryId)
  if (!x || x.date === date) return doc
  const first = monthOf(clock.today) + '-01'
  if (!isDate(date) || monthOf(date) !== monthOf(clock.today)) throw new InvalidError({ [entryId]: 'Choisissez une date de ce mois.' })
  const { entry, recurring: r } = x, { createdAt: _c, updatedAt: _u, history: _h, ...base } = r, id = `${r.id}-${date}`
  const ended = save(doc, 'recurring', r.start >= first ? { ...r, archived: true } : { ...r, end: addDays(first, -1) }, clock), next = save(ended, 'recurring', { ...base, id, start: date, skipped: [] }, clock)
  return date > clock.today ? remove(next, 'entries', entry.id, clock)
    : save(next, 'entries', { ...entry, recurringId: id, occurrence: date, date, due: date, payments: [{ ...entry.payments[0]!, date }] }, clock)
}

const WRONG_DAY = '2027-01-01', NOTE = 'Compté automatiquement à la date de paie.'
/** Une seule fois, en janvier 2027 : le foyer est payé en fin de mois, or le 1er était proposé d'office. Un salaire saisi, modifié ou déjà versé à l'épargne n'est pas touché. */
const wrongPays = (doc: Doc, today: ISODate): AutoPay[] => (doc.settings.paydayStart || monthOf(today) !== monthOf(WRONG_DAY) ? [] : autoPays(doc, today).filter(({ entry: e, date }) => date === WRONG_DAY && e.categoryId === SALARY && e.note === NOTE && e.amount === e.expected
  && !live(doc.transfers).some((t) => salaryOfTransfer(t) === e.payments[0]!.id)))
export const awaitsPayday = (doc: Doc, today: ISODate) => wrongPays(doc, today).length > 0
function fixPaydays(doc: Doc, clock: Clock): { doc: Doc; fixed: AutoPay[] } {
  const fixed = wrongPays(doc, clock.today)
  return { doc: fixed.length ? setSettings(fixed.reduce((d, x) => movePayday(d, x.entry.id, lastDay(monthOf(WRONG_DAY)), clock), doc), { paydayStart: true }) : doc, fixed }
}

/** Salaires qui reviennent chaque mois, mais dont la réception attend encore une confirmation. */
export const manualSalaries = (doc: Doc) => live(doc.recurring).filter((r) => r.kind === 'revenu' && r.categoryId === SALARY && !r.archived && !r.auto)
/** Les compte comme reçus chaque mois, à partir d'aujourd'hui : une paie passée et non confirmée n'est pas ajoutée d'office. */
export const autoSalaries = (doc: Doc, clock: Clock): Doc => manualSalaries(doc).reduce((d, r) => save(d, 'recurring', { ...r, auto: clock.today }, clock), doc)

/** Une seule fois : plus aucune validation à la main, les salaires réglés avec un compte sont reçus au jour de paie. */
const readySalaries = (doc: Doc) => (doc.settings.salaryStart ? [] : manualSalaries(doc).filter((r) => live(doc.accounts).some((a) => a.id === r.accountId && !a.archived)))
const startSalaries = (doc: Doc, clock: Clock): Doc => {
  const list = readySalaries(doc)
  return list.length ? setSettings(list.reduce((d, r) => save(d, 'recurring', { ...r, auto: clock.today }, clock), doc), { salaryStart: true }) : doc
}

export const awaitsUpkeep = (doc: Doc, today: ISODate) => awaitsHealth(doc) || awaitsWater(doc) || awaitsMineral(doc) || awaitsNames(doc) || awaitsSchool(doc, today) || awaitsPayday(doc, today) || !!doc.settings.autoSave || readySalaries(doc).length > 0 || dueIncomes(doc, today).length > 0

export function upkeep(doc: Doc, clock: Clock): { doc: Doc; notes: string[] } {
  const health = addHealth(doc, clock), school = correctSchool(addNames(health.doc, clock), clock), water = splitWater(school.doc, clock), mineral = addMineral(water.doc, clock)
  const paid = receiveIncomes(startSalaries(stopAutoSave(mineral.doc), clock), clock)
  const days = fixPaydays(paid.doc, clock)
  return { doc: days.doc, notes: [
    ...(school.name ? [`${school.name} : ${format(SCHOOL_AMOUNT, 'XOF')} par mois.`] : []),
    ...(health.added ? [`Santé : ${format(HEALTH_START, 'XOF')} par mois ajoutés aux dépenses prévues.`] : []),
    ...(water.done ? [`SODECI et eau minérale : deux lignes de ${format(WATER, 'XOF')} par mois. Vos paiements n’ont pas changé.`] : []),
    ...(mineral.added ? [`Eau minérale : ${format(WATER, 'XOF')} par mois ajoutés aux dépenses prévues.`] : []),
    ...(days.fixed.length ? [`${days.fixed.map((x) => x.recurring.title).join(' et ')} : payé${days.fixed.length > 1 ? 's' : ''} en fin de mois. Retiré${days.fixed.length > 1 ? 's' : ''} du 1er janvier, compté${days.fixed.length > 1 ? 's' : ''} le 31.`] : paid.notes)] }
}
