/** Accueil : quatre blocs. Chaque montant est un bouton vers les opérations qui le composent. */
import { useMemo, useState, type ReactNode } from 'react'
import { ChevronRight, CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { format, sum } from '../domain/money'
import { addDays, showMonth } from '../domain/dates'
import { dues } from '../domain/commitments'
import { insights, type Insight } from '../domain/insights'
import { budgetLines, type Pilot } from '../domain/pilot'
import { lastMonths, treasurySeries } from '../domain/series'
import { savingsView } from '../domain/savings'
import { TreasuryLine } from './charts'
import { Columns, Explorer, TipLine } from './explorer'
import { Sheet } from './kit'
import { alerts, Section } from './parts'
import { EyeButton, Secret, Veil } from './secret'
import { Status } from './ticks'
import { useApp } from './state'

type Fig = { l: string; n: ReactNode; go: () => void; secret?: boolean; bad?: boolean; est?: boolean }
const Figs = ({ list }: { list: Fig[] }) => <div className="figs">{list.map((x) => <button key={x.l} onClick={x.go}><small>{x.l}{x.est && ' (estimation)'}</small><b className={x.bad ? 'error' : ''}>{x.secret ? <Secret>{x.n}</Secret> : x.n}</b></button>)}</div>

/** D'où vient le montant libre, ou la fin de mois : la soustraction complète. */
export function FreeSheet({ p }: { p: Pilot }) {
  const { go } = useApp(), f = (n: number) => format(n, p.currency), li = (l: string, n: number, to: () => void, c = '') => <li className={c}><button type="button" onClick={to}><span>{l}</span><b>{f(n)}</b></button></li>
  return <Sheet title="Argent libre après engagements" dirty={false}><div className="withEye"><span>Argent réellement présent sur vos comptes courants</span><EyeButton /></div><Veil>
    <ul className="figlist tap">{li('Argent réel disponible', p.cash, () => go('comptes'))}{li('Postes du mois encore ouverts', -p.planLeft, () => go('simple'))}{p.billsLeft > 0 && li('Factures hors budget', -p.billsLeft, () => go('charges'))}{p.debtsLeft > 0 && li('Dettes et tontines', -p.debtsLeft, () => go('dettes'))}{li('Libre après engagements', p.free, () => go('simple'), 'end' + (p.free < 0 ? ' over' : ''))}{p.end !== null && li('Revenus encore attendus', p.awaited, () => go('revenus'))}{p.end !== null && li('Fin de mois, estimation', p.end, () => go('accueil'), 'end' + (p.end < 0 ? ' over' : ''))}</ul></Veil>
    <p>L’épargne n’est pas comptée ici. Un revenu attendu n’est pas de l’argent disponible.</p></Sheet>
}

export function Situation({ p }: { p: Pilot }) {
  const { month, go, show } = useApp(), f = (n: number) => format(n, p.currency), now = p.phase === 'en cours'
  return <Section title="Situation du mois" action={<EyeButton />}><Figs list={[
    { l: p.phase === 'passé' ? 'Argent en fin de mois' : 'Argent réel disponible', n: f(p.cash), secret: true, bad: p.cash < 0, go: () => go('comptes') },
    ...(p.phase === 'passé' ? [] : [{ l: 'Libre après engagements', n: f(p.free), secret: true, bad: p.free < 0, go: () => show(<FreeSheet p={p} />) }]),
    { l: p.phase === 'passé' ? 'Resté à payer' : 'Reste à payer', n: f(p.commitments), go: () => (p.phase === 'passé' ? go('charges') : show(<FreeSheet p={p} />)) },
    { l: 'Dépenses réalisées', n: f(p.spent), go: () => go('journal', { type: 'Dépense', month }) },
    { l: 'Revenus reçus', n: f(p.received), secret: true, go: () => go('journal', { type: 'Revenu', month }) },
    { l: 'Revenus prévus', n: f(p.incomePlanned), secret: true, go: () => go('revenus') },
    { l: 'Solde de départ', n: f(p.cashStart), secret: true, go: () => go('comptes') },
    { l: 'Non prévues', n: f(p.unplanned), go: () => go('journal', { month, unplanned: '1' }) },
    ...(now && p.end !== null ? [{ l: 'Fin de mois', n: f(p.end), secret: true, est: true, bad: p.end < 0, go: () => show(<FreeSheet p={p} />) }] : []),
    ...(now && p.daily !== null ? [{ l: 'Budget par jour', n: f(p.daily), secret: true, est: true, go: () => show(<FreeSheet p={p} />) }] : [])]} /></Section>
}

export function Execution({ p }: { p: Pilot }) {
  const { doc, month, go } = useApp(), f = (n: number) => format(n, p.currency), lines = useMemo(() => budgetLines(doc, p.v), [doc, p]), t = p.ticks, left = p.revised - p.spent, top = [...lines].sort((a, b) => b.actual - a.actual).slice(0, 4).filter((l) => l.actual > 0)
  if (!p.v.budget) return null
  return <Section title="Exécution du budget" action={<button className="soft quiet" onClick={() => go('budget')}>Ouvrir</button>}>
    <div className="bar main"><div className="meter" role="img" aria-label={`${p.rate ?? 0} % du budget consommé`}><i className={left < 0 ? 'over' : ''} style={{ width: Math.min(100, Math.max(0, p.rate ?? 0)) + '%' }} /></div><small>{p.rate === null ? 'Budget nul' : `${String(p.rate).replace('.', ',')} % consommé`}</small></div>
    <Figs list={[{ l: 'Budget initial', n: f(p.initial), go: () => go('budget') }, { l: 'Budget révisé', n: f(p.revised), go: () => go('budget') }, { l: 'Consommé', n: f(p.spent), go: () => go('journal', { type: 'Dépense', month }) }, { l: left < 0 ? 'Budget dépassé' : 'Restant', n: f(Math.abs(left)), bad: left < 0, go: () => go('simple') },
      { l: 'Dépassements', n: f(t.over), bad: t.over > 0, go: () => go('budget') }, { l: 'Économies', n: f(t.saved), go: () => go('budget') }]} />
    {top.map((l) => <button className="line slim" key={l.categoryId} onClick={() => go('journal', { categoryId: l.categoryId, month })}><span><b>{l.name}</b><small>{f(l.actual)} sur {f(l.revised)}</small></span><Status light={l.light} text={l.text} /></button>)}</Section>
}

export function SavingBlock({ p }: { p: Pilot }) {
  const { month, go } = useApp(), s = p.savings, f = (n: number) => format(n, p.currency), to = () => go('epargne')
  return <Section title={`Épargne de ${showMonth(month).toLowerCase()}`} action={<button className="soft quiet" onClick={to}>Ouvrir</button>}>
    {s.goal ? <div className="bar main"><div className="meter" role="img" aria-label="Part de l’objectif d’épargne atteinte"><i style={{ width: Math.min(100, Math.max(0, s.rate ?? 0)) + '%' }} /></div><small><Secret>{String(s.rate).replace('.', ',')} % de l’objectif</Secret></small></div> : null}
    <Figs list={[{ l: 'Objectif', n: s.goal === null ? 'À définir' : f(s.goal), secret: s.goal !== null, go: to }, { l: 'Versements', n: f(s.deposits), secret: true, go: to }, { l: 'Retraits', n: f(s.withdrawn), secret: true, bad: s.withdrawn > 0, go: to }, { l: 'Épargne nette', n: f(s.net), secret: true, bad: s.net < 0, go: to }, { l: 'Épargne cumulée', n: f(s.closing), secret: true, go: to }, { l: 'À reconstituer', n: f(s.toRebuild), secret: true, bad: s.toRebuild > 0, go: to }]} /></Section>
}

const ICON = { alerte: CircleAlert, attention: TriangleAlert, bien: CircleCheck, info: Info }
export function Actions({ p }: { p: Pilot }) {
  const { doc, month, today, go, session } = useApp(), [all, setAll] = useState(false), f = (n: number) => format(n, p.currency), now = p.phase === 'en cours'
  const list = useMemo(() => {
    const out: (Insight & { to?: () => void })[] = [], due = p.phase === 'à venir' ? [] : dues(doc, month, today, p.currency), late = due.filter((d) => d.date < today), soon = due.filter((d) => d.date >= today && d.date <= addDays(today, 7)), total = (l: typeof due) => f(sum(l.map((d) => d.amount)))
    if (late.length) out.push({ id: 'late', tone: 'alerte', text: `${late.length} échéance${late.length > 1 ? 's' : ''} en retard : ${total(late)}.`, to: () => go('charges') })
    if (soon.length) out.push({ id: 'soon', tone: 'attention', text: `${soon.length} échéance${soon.length > 1 ? 's' : ''} dans les 7 jours : ${total(soon)}.`, to: () => go('charges') })
    // Les charges et les enveloppes ont déjà leurs lignes : on garde ici les taux, les dettes et la sauvegarde.
    if (now) for (const a of alerts(doc, today, session.demo)) if (a.strong && !['charges', 'budget'].includes(a.view)) out.push({ id: a.text, tone: 'attention', text: a.text, to: () => go(a.view) })
    return [...out, ...insights(doc, p, today)]
  }, [doc, month, today, p, now])
  const open = (i: Insight & { to?: () => void }) => (i.to ? i.to() : i.view ? go(i.view, i.filters ?? {}) : i.categoryId ? go('journal', { categoryId: i.categoryId, month }) : go('simple'))
  /** Les phrases qui disent un solde ou une épargne suivent le masquage. */
  const hide = new Set(['free', 'pace', 'capacity', 'used', 'goal', 'rebuild'])
  return <Section title="Alertes et actions">{list.length ? <ul className="alerts toned" aria-label="Alertes">{list.slice(0, all ? 40 : 5).map((i) => { const Icon = ICON[i.tone]; return <li key={i.id} className={i.tone}><button onClick={() => open(i)}><Icon aria-hidden /><span>{i.estimate && <em className="tag">Estimation</em>}{hide.has(i.id) ? <Mask text={i.text} /> : i.text}</span><ChevronRight aria-hidden /></button></li> })}</ul> : <p className="empty">Rien à signaler.</p>}
    {list.length > 5 && <button className="soft wide" onClick={() => setAll(!all)}>{all ? 'Réduire' : `Voir les ${list.length - 5} autres`}</button>}</Section>
}
const Mask = ({ text }: { text: string }) => <>{text.split(/((?:-|−)?\d[\d\u202f\u00a0 ]*(?:FCFA|,\d+\s?\$(?:\s?CA)?))/).map((x, i) => (i % 2 ? <Secret key={i}>{x}</Secret> : x))}</>

/** Graphiques ouverts à la demande : ils ne ralentissent pas l'accueil. */
export function Charts({ p }: { p: Pilot }) {
  const [open, setOpen] = useState(false)
  return <details className="card charts" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>Graphiques</summary>{open && <ChartsBody p={p} />}</details>
}
function ChartsBody({ p }: { p: Pilot }) {
    const { doc, month, today } = useApp(), [picked, pick] = useState(month)
    const s = treasurySeries(doc, month, today), f = (n: number) => format(n, p.currency), six = lastMonths(month, 6), sv = savingsView(doc, month, today), rows = six.map((m) => sv.months.find((x) => x.month === m)).filter((x) => x !== undefined), lines = budgetLines(doc, p.v).filter((l) => l.revised || l.actual), top = Math.max(1, ...lines.flatMap((l) => [l.revised, l.actual]))
    return <><h3>Argent disponible, jour par jour</h3>{month <= today.slice(0, 7) ? <Veil><TreasuryLine points={s.points} currency={p.currency} /></Veil> : <p className="empty">Mois à venir.</p>}
      {lines.length > 0 && <><h3>Prévu et réel par poste</h3><div className="versus">{lines.map((l) => <div key={l.categoryId}><span>{l.name}<b>{f(l.actual)} / {f(l.revised)}</b></span><i aria-hidden><u style={{ width: (l.revised * 100) / top + '%' }} /><u className={l.gap > 0 ? 'real over' : 'real'} style={{ width: (Math.max(0, l.actual) * 100) / top + '%' }} /></i></div>)}</div><p className="legend"><span><i className="key plan" />Prévu</span><span><i className="key out" />Réel</span></p></>}
      {rows.some((r) => r.total) && <><h3>Évolution de l’épargne</h3><Veil><Columns c={p.currency} selected={picked} onPick={pick} cols={rows.map((m) => ({ month: m.month, bars: [{ value: m.total, className: 'bar-in' }], label: `${showMonth(m.month)} : ${f(m.total)}`, tip: <TipLine k="in" l="Épargne" v={f(m.total)} /> }))} /></Veil></>}
      <Explorer /></>
}
