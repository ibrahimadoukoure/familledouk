/**
 * Observations du mois, tirées des seules données enregistrées. Chacune porte ses chiffres ; sans données suffisantes, elle n'apparaît pas.
 * Les projections sont marquées « estimation ».
 */
import { format } from './money'
import { addMonths, lastDay, monthOf, type ISODate, type Month } from './dates'
import { live } from './engine'
import { monthEnd } from './forecast'
import { budgetLines, type Pilot } from './pilot'
import { average, hasData, lastThree, period } from './review'
import { savingsView } from './savings'
import { quickView } from './quick'
import type { Doc } from './types'

export interface Insight { id: string; tone: 'alerte' | 'attention' | 'bien' | 'info'; text: string; estimate?: true; categoryId?: string; view?: 'journal' | 'epargne' | 'simple' | 'comptes' | 'budget'; filters?: Record<string, string> }

export function insights(doc: Doc, p: Pilot, today: ISODate): Insight[] {
  const f = (n: number) => format(n, p.currency), out: Insight[] = [], add = (x: Insight) => out.push(x), { v, savings: s, month } = p, before = addMonths(month, -1), past = lastThree(doc, month)
  const lines = budgetLines(doc, v)
  for (const l of lines.filter((x) => x.gap > 0 && x.revised > 0).sort((a, b) => b.gap - a.gap).slice(0, 3))
    add({ id: 'over' + l.categoryId, tone: 'alerte', categoryId: l.categoryId, text: `${l.name} dépasse son budget de ${f(l.gap)}, soit ${l.gapRate} %.` })
  for (const l of lines.filter((x) => x.hidden > 0).slice(0, 2)) add({ id: 'hid' + l.categoryId, tone: 'attention', categoryId: l.categoryId, text: `${l.name} tient dans son budget révisé, mais dépasse de ${f(l.hidden)} ce qui était prévu au départ.` })
  if (p.unplanned > 0 && p.spent > 0) add({ id: 'unplanned', tone: p.unplanned * 5 > p.spent ? 'attention' : 'info', view: 'journal', filters: { unplanned: '1', month }, text: `Les dépenses non prévues représentent ${Math.round((p.unplanned * 100) / p.spent)} % des dépenses du mois, soit ${f(p.unplanned)}.` })
  if (s.withdrawn > 0) add({ id: 'used', tone: 'attention', view: 'epargne', text: s.deposits > 0 ? `${f(s.withdrawn)} ont été retirés de l’épargne, soit ${Math.round((s.withdrawn * 100) / s.deposits)} % de ce qui y a été versé ce mois-ci.` : `${f(s.withdrawn)} ont été retirés de l’épargne, sans versement ce mois-ci.` })
  if (s.goal && s.left > 0 && p.phase !== 'à venir') add({ id: 'goal', tone: 'info', view: 'epargne', text: p.phase === 'passé' ? `Il a manqué ${f(s.left)} pour atteindre l’objectif d’épargne.` : `Il reste ${f(s.left)} à épargner pour atteindre l’objectif du mois.` })
  else if (s.goal && !s.left) add({ id: 'goal', tone: 'bien', view: 'epargne', text: `L’objectif d’épargne du mois est atteint : ${f(s.net)} nets pour ${f(s.goal)}.` })
  const spare = savingsView(doc, month, today).moves.length ? s.toRebuild : 0
  if (spare > 0) add({ id: 'rebuild', tone: 'attention', view: 'epargne', text: `${f(spare)} restent à reconstituer dans l’épargne.` })
  // Postes qui ont nettement bougé depuis le mois précédent terminé. Un mois en cours n'est pas comparé avant sa fin.
  if (hasData(doc, before)) {
    const was = quickView(doc, before, today), old = new Map(was.lines.map((l) => [l.categoryId, l.paid]))
    const moved = v.lines.flatMap((l) => { const o = old.get(l.categoryId) ?? 0, gap = l.paid - o; return o > 0 && gap * 5 >= o && (p.phase === 'passé' || gap > 0) ? [{ l, o, gap }] : [] }).sort((a, b) => b.gap - a.gap)
    for (const x of moved.slice(0, 2)) add({ id: 'up' + x.l.categoryId, tone: x.l.fixed ? 'attention' : 'info', categoryId: x.l.categoryId, text: `${x.l.name} a augmenté de ${Math.round((x.gap * 100) / x.o)} % par rapport au mois précédent, soit ${f(x.gap)} de plus.` })
  }
  if (p.phase === 'en cours') {
    add(p.free >= 0 ? { id: 'free', tone: 'bien', text: `Il resterait ${f(p.free)} après tous les engagements du mois, avec l’argent déjà présent.` } : { id: 'free', tone: p.end !== null && p.end < 0 ? 'alerte' : 'attention', text: `L’argent présent ne couvre pas encore tous les engagements : il manque ${f(-p.free)}${p.awaited ? `, et ${f(p.awaited)} sont attendus` : ''}.` })
    const end = monthEnd(doc, today), passed = Math.round((Number(today.slice(8)) * 100) / Number(lastDay(month).slice(8)))
    if (end.ok && v.budget) add({ id: 'pace', tone: end.f.left < 0 ? 'alerte' : 'info', estimate: true, text: end.f.left < 0 ? `Au rythme actuel, le mois se terminerait avec ${f(-end.f.left)} de déficit.` : `Au rythme actuel, les dépenses atteindraient ${f(end.f.total)} en fin de mois.` })
    if (p.rate !== null && p.rate > passed + 10) add({ id: 'speed', tone: 'attention', text: `${String(p.rate).replace('.', ',')} % du budget est dépensé alors que ${passed} % du mois est écoulé.` })
  }
  const unclear = missingReasons(doc, month)
  if (unclear) add({ id: 'reasons', tone: 'attention', view: 'journal', filters: { unjustified: '1', month }, text: `${unclear} ${unclear > 1 ? 'dépenses nécessitent un motif plus précis' : 'dépense nécessite un motif plus précis'}.` })
  if (past.length >= 2) {
    const m = average(period(doc, past, today))
    if (m.received > 0) add({ id: 'capacity', tone: 'info', estimate: true, view: 'epargne', text: m.received >= m.spent ? `Capacité d’épargne constatée : environ ${f(m.received - m.spent)} par mois, moyenne des ${past.length} derniers mois.` : `Sur les ${past.length} derniers mois, les dépenses ont dépassé les revenus de ${f(m.spent - m.received)} par mois en moyenne.` })
  }
  const rising = live(doc.recurring).filter((r) => r.kind === 'depense' && !r.archived && r.currency === p.currency).flatMap((r) => { const f0 = r.former?.at(-1); return f0 && f0.amount < r.amount && monthOf(f0.until) >= addMonths(month, -2) ? [{ r, by: r.amount - f0.amount }] : [] })
  for (const x of rising.slice(0, 2)) add({ id: 'rec' + x.r.id, tone: 'info', categoryId: x.r.categoryId, text: `« ${x.r.title} » revient chaque mois avec ${f(x.by)} de plus qu’avant.` })
  const order = { alerte: 0, attention: 1, bien: 2, info: 3 }
  return out.sort((a, b) => order[a.tone] - order[b.tone])
}

/** Dépense non prévue sans motif, ou dont l'intitulé ne dit rien. Une dépense courante n'a pas à se justifier. */
export const unjustified = (e: { kind: string; unplanned: boolean; reason?: string; title: string; note: string }, category: string) => {
  const t = (e.reason || e.title).trim().toLowerCase(), vague = t.length < 4 || ['divers', 'dépense', 'depense', 'autre', 'achat', 'imprévu', 'imprevu', category.toLowerCase()].includes(t)
  return e.kind === 'depense' && e.unplanned && vague && !e.note.trim()
}
export const missingReasons = (doc: Doc, month: Month) => { const names = new Map(doc.categories.map((c) => [c.id, c.name])); return live(doc.entries).filter((e) => e.currency === doc.settings.displayCurrency && (e.budgetMonth || monthOf(e.date)) === month && unjustified(e, names.get(e.categoryId) ?? '')).length }
