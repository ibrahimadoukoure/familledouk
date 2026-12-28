/** Coach de la semaine et prévision de fin de mois au rythme réel. */
import { useMemo, useState } from 'react'
import { Check, ChevronRight, CircleAlert, Compass, Lightbulb, ThumbsUp } from 'lucide-react'
import { format } from '../domain/money'
import { monthOf, showDate } from '../domain/dates'
import { coach, handled, type Advice } from '../domain/coach'
import { asideText, howForecast, monthEnd } from '../domain/forecast'
import { setSettings } from '../domain/commands'
import { hideAmounts, isPrivate } from '../domain/mask'
import { Secret } from './secret'
import { useApp } from './state'

const ICON = { alerte: CircleAlert, action: Lightbulb, bravo: ThumbsUp }, OPEN: Record<Advice['view'], string> = { journal: 'Voir les opérations', budget: 'Ouvrir le budget', charges: 'Voir les échéances', projets: 'Ouvrir l’épargne', comptes: 'Voir les comptes', devises: 'Ouvrir les taux', simple: 'Noter une dépense' }

export function CoachPanel() {
  const { doc, month, today, mutate, go, hidden } = useApp(), veil = (t: string) => (hidden && isPrivate(t) ? hideAmounts(t) : t), [all, setAll] = useState(false), [wide, setWide] = useState(() => matchMedia('(min-width:881px)').matches)
  const c = useMemo(() => coach(doc, today), [doc, today]), p = useMemo(() => monthEnd(doc, today), [doc, today])
  if (month !== monthOf(today)) return null
  const done = handled(doc, c.week), open = c.advice.filter((a) => !done.includes(a.id)), shown = all ? open : open.slice(0, 3), unit = doc.settings.displayCurrency, f = (n: number) => format(n, unit)
  const mark = (id: string, on: boolean) => void mutate((d) => { const l = handled(d, c.week); return setSettings(d, { coach: { week: c.week, done: on ? [...new Set([...l, id])] : l.filter((x) => x !== id) } }) }, on ? 'Conseil traité pour cette semaine.' : 'Conseil rétabli.', undefined, on ? () => mark(id, false) : undefined)
  const act = (a: Advice) => (a.view === 'simple' ? document.getElementById('saisie')?.scrollIntoView({ block: 'start' }) : go(a.view, a.view === 'journal' && a.categoryId ? { categoryId: a.categoryId, paidIn: month } : {}))
  return <section className="dkpanel dkcoach" id="coach"><details open={wide} onToggle={(e) => setWide(e.currentTarget.open)}><summary><h2><Compass />Coach de la semaine</h2>{!wide && <span className={open[0]?.tone}>{(open[0] && veil(open[0].title)) ?? 'Rien à signaler cette semaine.'}</span>}</summary><div className="dkcoachgrid">
    <div><p>Du {showDate(c.week).slice(0, 5)} au {showDate(c.end).slice(0, 5)} · {f(c.spent)} dépensés cette semaine{c.usual !== null && `, ${f(c.usual)} par semaine en moyenne`}</p>
      {shown.length ? <ol>{shown.map((a) => { const Icon = ICON[a.tone]; return <li key={a.id} className={a.tone}><i aria-hidden><Icon /></i><div><b>{veil(a.title)}</b><p>{veil(a.why)}</p>
        <span className="actions"><button className="soft" onClick={() => act(a)}>{OPEN[a.view]}<ChevronRight /></button><button className="soft quiet" onClick={() => mark(a.id, true)}><Check />C’est fait<span className="sr"> : {a.title}</span></button></span></div></li> })}</ol>
        : <p className="empty">{c.advice.length ? 'Tous les conseils sont traités.' : 'Rien à signaler cette semaine.'}</p>}
      {open.length > 3 && <button className="soft quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Réduire' : `Voir ${open.length - 3} autre${open.length > 4 ? 's' : ''} conseil${open.length > 4 ? 's' : ''}`}</button>}</div>
    <div className="dkforecast"><h3>Fin de mois au rythme réel</h3>{!p.ok ? <><p>{p.why}</p><p>Déjà payé : <b>{f(p.spent)}</b>. Charges connues restant à payer : <b>{f(p.committed)}</b>{p.late > 0 && `, dont ${f(p.late)} en retard`}.</p></> : <>
      <strong>{f(p.f.total)}</strong><small>de dépenses estimées{p.f.low !== null && p.f.high !== null && p.f.high > p.f.low ? `, entre ${f(p.f.low)} et ${f(p.f.high)}` : ''}</small>
      <Bar f={p.f} />
      {p.f.income > 0 ? <p className={p.f.left < 0 ? 'error' : ''}>{p.f.left < 0 ? 'Il manquerait' : 'Il resterait'} <b><Secret>{f(Math.abs(p.f.left))}</Secret></b> sur <Secret>{f(p.f.income)}</Secret> de revenus{hidden ? '' : asideText(p.f.transfers, f)}.</p> : <p>Aucun revenu ce mois-ci.</p>}
      {p.f.budget !== null && <p>{p.f.total > p.f.budget ? `${f(p.f.total - p.f.budget)} au-dessus du budget de ${f(p.f.budget)}.` : `Dans le budget de ${f(p.f.budget)}.`}</p>}
      <details><summary>Comment est-ce calculé ?</summary><p>{veil(howForecast(p.f))}</p></details></>}</div></div></details></section>
}
/** Trois parts qui composent l'estimation, avec le repère du budget. */
function Bar({ f }: { f: { spent: number; committed: number; coming: number; total: number; budget: number | null; currency: 'XOF' | 'CAD' } }) {
  const top = Math.max(f.total, f.budget ?? 0, 1), parts = [['paid', 'Payé', Math.max(0, f.spent)], ['known', 'Charges connues', f.committed], ['next', 'Dépenses courantes à venir', f.coming]] as const
  return <div className="dkbar"><div aria-hidden>{parts.map(([k, , n]) => n > 0 && <i key={k} className={k} style={{ width: `${(n * 100) / top}%` }} />)}{f.budget !== null && <u style={{ left: `${(f.budget * 100) / top}%` }} />}</div>
    <ul>{parts.map(([k, l, n]) => <li key={k}><i className={'key ' + k} aria-hidden />{l}<b>{format(n, f.currency)}</b></li>)}{f.budget !== null && <li><i className="key mark" aria-hidden />Budget<b>{format(f.budget, f.currency)}</b></li>}</ul></div>
}
