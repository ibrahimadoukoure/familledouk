/**
 * Coach de la semaine : des règles fixes et vérifiables, chacune appuyée sur les chiffres du budget.
 * Aucun conseil n'apparaît sans le calcul qui le justifie. La liste se renouvelle chaque lundi.
 */
import { format, sum } from './money'
import { addDays, addMonths, daysBetween, lastDay, monthOf, showDate, type ISODate } from './dates'
import { LIQUID } from './defaults'
import { balance, flows, goalView, isStale, live, rateAt, savingFlows } from './engine'
import { disputes } from './disputes'
import { findBudget } from './budget'
import { monthEnd } from './forecast'
import { quickView } from './quick'
import { dues } from './commitments'
import type { Doc } from './types'

export type AdviceView = 'journal' | 'budget' | 'charges' | 'projets' | 'comptes' | 'devises' | 'simple'
export interface Advice { id: string; tone: 'alerte' | 'action' | 'bravo'; title: string; why: string; view: AdviceView; categoryId?: string }
export interface Coach { week: ISODate; end: ISODate; spent: number; usual: number | null; advice: Advice[] }

/** Lundi de la semaine. */
export const weekOf = (d: ISODate): ISODate => addDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7))

export function coach(doc: Doc, today: ISODate): Coach {
  const month = monthOf(today), v = quickView(doc, month, today), c = v.currency, f = (n: number) => format(n, c), week = weekOf(today), sunday = addDays(week, 6), end = lastDay(month)
  const out = flows(doc).filter((x) => x.kind === 'depense' && x.currency === c), between = (a: ISODate, b: ISODate) => out.filter((x) => x.date >= a && x.date <= b)
  const total = (l: { amount: number }[]) => sum(l.map((x) => x.amount))
  const before = [1, 2, 3, 4].map((n) => between(addDays(week, -7 * n), addDays(week, -7 * n + 6))).filter((l) => l.length)
  const usual = before.length >= 2 ? Math.round(before.reduce((s, l) => s + total(l), 0) / before.length) : null
  const advice: Advice[] = [], add = (a: Advice) => advice.push(a)
  const day = Number(today.slice(8)), size = Number(end.slice(8)), left = size - day + 1, passed = day / size

  // 1. Échéances des sept prochains jours face à l'argent disponible.
  const soon = addDays(today, 7), bills = dues(doc, month, today, c, soon).map((d) => ({ n: d.title, d: d.date, a: d.amount }))
  if (bills.length) {
    const due = sum(bills.map((b) => b.a)), cash = sum(live(doc.accounts).filter((a) => a.currency === c && LIQUID.includes(a.type) && !a.archived).map((a) => balance(doc, a, today))), late = bills.filter((b) => b.d < today)
    add({ id: 'echeances', tone: cash < due || late.length ? 'alerte' : 'action', view: 'charges', title: cash < due ? `Il manque ${f(due - cash)} pour les échéances des sept prochains jours` : `Réservez ${f(due)} pour les échéances des sept prochains jours`,
      why: `${bills.slice(0, 3).map((b) => `${b.n} ${f(b.a)} (${b.d < today ? 'en retard depuis le' : 'le'} ${showDate(b.d)})`).join(', ')}${bills.length > 3 ? ` et ${bills.length - 3} autre${bills.length > 4 ? 's' : ''}` : ''}. Disponible sur vos comptes courants : ${f(cash)}.` })
  }
  // 2. Enveloppes dépassées, puis enveloppes consommées trop vite.
  const flexible = v.lines.filter((l) => !l.fixed && l.planned > 0), over = v.lines.filter((l) => l.planned > 0 && l.left < 0).sort((a, b) => a.left - b.left)[0]
  if (over) {
    const donor = flexible.filter((l) => l.left > 0 && l.left / l.planned > 1 - passed).sort((a, b) => b.left - a.left)[0]
    add({ id: 'depasse:' + over.id, tone: 'alerte', view: 'budget', categoryId: over.id, title: `${over.name} dépasse son enveloppe de ${f(-over.left)}`,
      why: `${f(over.paid)} payés pour ${f(over.planned)} prévus. ${donor ? `Il reste ${f(donor.left)} dans « ${donor.name} » : vous pouvez y prendre ${f(Math.min(donor.left, -over.left))} en révisant le budget.` : 'Aucune autre enveloppe n’a de marge suffisante : le dépassement réduit votre fin de mois.'}` })
  }
  const fast = flexible.filter((l) => !l.settled && l.left > 0 && day >= 4 && left > 1 && l.paid / l.planned > passed + 0.15).sort((a, b) => b.paid / b.planned - a.paid / a.planned)[0]
  if (fast) add({ id: 'rythme:' + fast.id, tone: 'action', view: 'journal', categoryId: fast.id, title: left > 7 ? `Limitez ${fast.name} à ${f(Math.floor((fast.left * 7) / left))} par semaine` : `Gardez ${fast.name} sous ${f(fast.left)} jusqu’au ${showDate(end)}`,
    why: `${Math.round((fast.paid * 100) / fast.planned)} % de l’enveloppe est utilisé alors que ${Math.round(passed * 100)} % du mois est passé. Il reste ${f(fast.left)} pour ${left} jours.` })
  // 3. Fin de mois au rythme réel.
  const p = monthEnd(doc, today)
  if (p.ok && v.budget && p.f.left < 0) add({ id: 'fin-de-mois', tone: 'alerte', view: 'journal', title: p.f.rest > 1 && -p.f.left <= p.f.coming ? `Dépensez ${f(Math.ceil(-p.f.left / p.f.rest))} de moins par jour pour finir à l’équilibre` : `Le mois se terminerait avec ${f(-p.f.left)} de trop dépensés`,
    why: `Au rythme actuel, les dépenses atteindraient ${f(p.f.total)} pour ${f(p.f.income)} de revenus${p.f.transfers ? ` et ${f(p.f.transfers)} de virements nets` : ''}.${-p.f.left > p.f.coming ? ' Réduire les dépenses courantes ne suffira pas : regardez aussi les charges à venir.' : ''}` })
  // 4. Poste nettement au-dessus de ses habitudes.
  const top = (id: string) => doc.categories.find((x) => x.id === id)?.parentId ?? id, spentBy = (m: string) => { const g = new Map<string, number>(); for (const x of out) if (monthOf(x.date) === m) g.set(top(x.categoryId), (g.get(top(x.categoryId)) ?? 0) + x.amount); return g }
  const past = [1, 2, 3].map((n) => spentBy(addMonths(month, -n))), high = [...spentBy(month)].flatMap(([id, a]) => {
    const known = past.flatMap((g) => (g.get(id) ? [g.get(id)!] : [])), mean = known.length >= 2 ? Math.round(sum(known) / known.length) : 0
    return mean > 0 && a * 10 > mean * 13 && id !== over?.id ? [{ id, a, mean, n: known.length }] : []
  }).sort((a, b) => b.a - b.mean - (a.a - a.mean))[0]
  if (high) add({ id: 'hausse:' + high.id, tone: 'action', view: 'journal', categoryId: high.id, title: `Vérifiez ${doc.categories.find((x) => x.id === high.id)?.name} : ${f(high.a - high.mean)} de plus que d’habitude`, why: `${f(high.a)} ce mois, contre ${f(high.mean)} en moyenne sur ${high.n} mois précédents.` })
  // 5. Objectifs d'épargne.
  const put = savingFlows(doc).filter((x) => monthOf(x.date!) === month)
  const goal = live(doc.goals).filter((g) => !g.archived).map((g) => ({ g, s: goalView(doc, g, today) })).filter((x) => x.s.currency === c && x.s.left > 0 && x.s.monthly).sort((a, b) => (a.g.end ?? '9').localeCompare(b.g.end ?? '9')).map((x) => ({ ...x, done: sum(live(doc.transfers).filter((t) => t.toId === x.g.accountId && monthOf(t.date) === month).map((t) => t.received)) }))
  const short = goal.find((x) => x.done < x.s.monthly!), spare = p.ok ? p.f.left : v.forecast
  if (short) {
    const need = short.s.monthly! - short.done, room = spare === null ? null : Math.min(need, Math.max(0, spare))
    if (room === null || room > 0) add({ id: 'objectif:' + short.g.id, tone: 'action', view: 'projets', title: room === null ? `« ${short.g.name} » demande ${f(need)} ce mois-ci` : `Versez ${f(room)} pour « ${short.g.name} »`,
      why: `Pour l’atteindre à la date prévue, il faut ${f(short.s.monthly!)} par mois ; ${f(short.done)} versés ce mois-ci.${room !== null && room < need ? ' Le montant proposé se limite à ce que la prévision de fin de mois laisse.' : ''}` })
  } else if (goal.length && put.length) add({ id: 'objectif-tenu', tone: 'bravo', view: 'projets', title: 'Versements d’épargne du mois effectués', why: goal.map((x) => `${x.g.name} : ${f(x.done)} versés pour ${f(x.s.monthly!)} nécessaires`).join(', ') + '.' })
  // 6. Réserve face aux dépenses obligatoires.
  const must = [1, 2, 3].map((n) => addMonths(month, -n)).map((m) => total(out.filter((x) => x.obligatory && monthOf(x.date) === m))).filter((n) => n > 0)
  if (must.length >= 2) {
    const mean = Math.round(sum(must) / must.length), stock = sum(live(doc.accounts).filter((a) => a.currency === c && a.type === 'epargne').map((a) => balance(doc, a, today)))
    if (stock < mean) add({ id: 'reserve', tone: 'action', view: 'projets', title: `Portez votre épargne à ${f(mean)}, soit un mois de charges obligatoires`, why: `Vos dépenses obligatoires s’élèvent à ${f(mean)} par mois en moyenne ; votre épargne en ${c === 'XOF' ? 'FCFA' : 'dollars canadiens'} est de ${f(stock)}.` })
  }
  // 7. Tenue du budget : sans saisie récente, les autres conseils perdent leur valeur.
  const lastDate = out.filter((x) => x.date <= today).map((x) => x.date).sort().at(-1)
  if (!v.budget) add({ id: 'budget:' + month, tone: 'action', view: 'budget', title: 'Préparez les enveloppes du mois', why: 'Aucun budget n’existe pour ce mois : ni reste à dépenser ni marge ne peuvent être calculés.' })
  else if (left <= 7 && !findBudget(doc, addMonths(month, 1), c)) add({ id: 'budget:' + addMonths(month, 1), tone: 'action', view: 'budget', title: 'Préparez le budget du mois prochain', why: `Le mois se termine le ${showDate(end)}. Les enveloppes actuelles seront proposées comme point de départ.` })
  if (lastDate && daysBetween(lastDate, today) >= 7) advice.unshift({ id: 'saisie', tone: 'alerte', view: 'simple', title: 'Complétez vos dépenses de la semaine', why: `La dernière dépense notée date du ${showDate(lastDate)}. Sans saisie récente, la prévision et les conseils sont faussés.` })
  // En tête : deux versions d'une même fiche : tant que le foyer n'a pas tranché, les montants restent à confirmer.
  const open = disputes(doc)
  if (open.length) advice.unshift({ id: 'desaccord', tone: 'alerte', view: 'simple', title: open.length > 1 ? `${open.length} saisies à départager` : `Choisissez la bonne version de « ${open[0]!.name} »`, why: 'Deux appareils ont enregistré des montants différents. Les soldes et la prévision restent à confirmer jusqu’à votre choix.' })
  const rate = rateAt(doc.rates, today), both = new Set(live(doc.accounts).map((a) => a.currency)).size > 1
  if (both && (!rate || isStale(rate, today, doc.settings.staleDays))) add({ id: 'taux', tone: 'action', view: 'devises', title: 'Actualisez le taux FCFA / dollar canadien', why: rate ? `Le dernier taux date du ${showDate(rate.date)}.` : 'Aucun taux n’est enregistré : vos comptes dans l’autre devise ne sont pas additionnés.' })
  if (usual !== null && !advice.some((a) => a.tone === 'alerte')) { const done = total(between(addDays(week, -7), addDays(week, -1))); if (done > 0 && done < usual) add({ id: 'semaine', tone: 'bravo', view: 'journal', title: `Semaine dernière plus légère de ${f(usual - done)}`, why: `${f(done)} dépensés, contre ${f(usual)} par semaine en moyenne sur les ${before.length} dernières.` }) }
  const order = { alerte: 0, action: 1, bravo: 2 }
  return { week, end: sunday, spent: total(between(week, today)), usual, advice: advice.map((a, i) => ({ a, i })).sort((x, y) => order[x.a.tone] - order[y.a.tone] || x.i - y.i).map((x) => x.a) }
}
/** Conseils traités cette semaine. Une nouvelle semaine repart d'une liste vide. */
export const handled = (doc: Doc, week: ISODate): string[] => (doc.settings.coach?.week === week ? doc.settings.coach.done : [])
