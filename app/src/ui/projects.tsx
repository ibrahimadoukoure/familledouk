/** Épargne, projets familiaux et placements, avec simulation de versement. */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { AmountInput } from './amount'
import { format, LABEL, parseAmount, toInput } from '../domain/money'
import { monthOf, showDate, showMonth } from '../domain/dates'
import { goalView, live, movements } from '../domain/engine'
import { scenarios } from '../domain/series'
import type { Goal } from '../domain/types'
import { GoalForm, TransferForm } from './forms'
import { Empty, Section } from './parts'
import { useApp } from './state'

export function Ring({ percent }: { percent: number }) {
  const r = 27, c = 2 * Math.PI * r
  return <svg className="ring" viewBox="0 0 64 64" aria-hidden><circle cx="32" cy="32" r={r} /><circle cx="32" cy="32" r={r} className="on" strokeDasharray={`${(c * percent) / 100} ${c}`} transform="rotate(-90 32 32)" /><text x="32" y="37" textAnchor="middle">{percent} %</text></svg>
}
export function GoalLine({ g }: { g: Goal }) {
  const { doc, today } = useApp()
  const v = goalView(doc, g, today)
  return <div className="goalline"><Ring percent={v.percent} /><span><b>{g.name}</b><small>{format(v.saved, v.currency)} sur {format(g.target, v.currency)}{g.end && ` · ${showMonth(g.end).toLowerCase()}`}</small>{v.monthly && v.left > 0 ? <small>{format(v.monthly, v.currency)} par mois nécessaires</small> : null}</span></div>
}

function Simulator({ g }: { g: Goal }) {
  const { doc, today } = useApp()
  const v = goalView(doc, g, today)
  const [text, setText] = useState(v.monthly ? toInput(v.monthly, v.currency) : '')
  const n = parseAmount(text, v.currency), list = n ? scenarios(v.left, n, monthOf(today)) : []
  const id = 'sim-' + g.id
  if (!v.left) return <p className="note">Objectif atteint.</p>
  return <div className="simulator"><div className="field"><label htmlFor={id}>Si nous versons chaque mois ({LABEL[v.currency]})</label><AmountInput id={id} currency={v.currency} value={text} set={setText} /></div>
    {text.trim() && !list.length ? <p className="error">{n ? 'Versement trop faible : l’objectif demanderait plus de cinquante ans.' : 'Montant illisible.'}</p>
      : <div className="scenarios" aria-live="polite">{list.map((s) => <div key={s.name} className={g.end && s.end > g.end ? 'missed' : ''}><small>{s.name}</small><b>{showMonth(s.end)}</b><small>{format(s.monthly, v.currency)} par mois, {s.months} mois</small>{g.end && <em>{s.end > g.end ? 'Après l’échéance' : 'Dans les temps'}</em>}</div>)}</div>}
    <p>Il reste {format(v.left, v.currency)} à réunir. Hypothèses : 70 %, 100 % et 120 % du versement indiqué, sans intérêts ni frais. Rien n’est enregistré.</p></div>
}

export function Projects() {
  const { doc, show } = useApp()
  const goals = live(doc.goals), order = { haute: 0, normale: 1, basse: 2 }
  const [open, setOpen] = useState('')
  return <>{(['projet', 'placement'] as const).map((k) => { const list = goals.filter((g) => g.kind === k).sort((a, b) => Number(a.archived) - Number(b.archived) || order[a.priority] - order[b.priority]); return <Section key={k} title={k === 'projet' ? 'Épargne et projets familiaux' : 'Placements'} action={<button className={k === 'projet' ? 'cta small' : 'soft'} onClick={() => show(<GoalForm key={k} kind={k} />)}><Plus />{k === 'projet' ? 'Projet' : 'Placement'}</button>}>
    {k === 'placement' && <p>Seul le capital versé est suivi. La valeur de marché et le rendement ne sont pas gérés.</p>}
    <div className="goals">{list.map((g) => { const last = movements(doc, g.accountId).slice(0, 3), c = doc.accounts.find((a) => a.id === g.accountId)!.currency; return <article className="goal" key={g.id}>
      <GoalLine g={g} />{(g.priority !== 'normale' || g.archived) && <em className="tag pill">{g.archived ? 'Archivé' : 'Priorité ' + g.priority}</em>}
      <span className="actions"><button className="cta small" onClick={() => show(<TransferForm key={g.id} toId={g.accountId} />)}>Verser</button><button className="soft" onClick={() => show(<TransferForm key={g.id + 'r'} fromId={g.accountId} />)}>Retirer</button>
        <button className="soft" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? '' : g.id)}>Simuler</button><button className="soft quiet" onClick={() => show(<GoalForm key={g.id} goal={g} />)}>Modifier</button></span>
      {open === g.id && <Simulator g={g} />}
      {last.length > 0 && <div className="moves">{last.map((m, i) => <div className="move" key={i}><span>{m.label}<small>{showDate(m.date)}</small></span><b className={m.amount > 0 ? 'green' : ''}>{m.amount > 0 ? '+ ' : ''}{format(m.amount, c)}</b></div>)}</div>}</article> })}</div>
    {!list.length && <Empty>{k === 'projet' ? 'Fonds d’urgence, études, installation au Canada : créez un projet, l’argent mis de côté sera suivi sur son propre compte.' : 'Aucun placement suivi.'}</Empty>}</Section> })}</>
}
