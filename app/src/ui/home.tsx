import { useMemo, useState } from 'react'
import { ArrowLeftRight, BanknoteArrowDown, BanknoteArrowUp, Check, ReceiptText } from 'lucide-react'
import { CURRENCIES, format, LABEL, sum } from '../domain/money'
import { addMonths, daysBetween, lastDay, monthOf, showMonth } from '../domain/dates'
import { dueOf, live, monthView, yearRows } from '../domain/engine'
import { budgetView, findBudget } from '../domain/budget'
import { treasurySeries } from '../domain/series'
import { FlowBars, TreasuryLine } from './charts'
import { AccountForm, BudgetForm, EntryForm, TransferForm } from './forms'
import { SalaryCard } from './income'
import { Disputes } from './disputes'
import { alerts, atClose, BillLine, Empty, PlannedLine, Ranking, RateNote, Section, Tile } from './parts'
import { GoalLine } from './projects'
import { ChargesForm, SalaryForm } from './setup'
import { EyeButton, Secret, Veil } from './secret'
import { Total, useApp } from './state'

const HIDDEN = 'douk-etapes-masquees'
export function Steps() {
  const { doc, today, show, go } = useApp()
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDDEN) === '1')
  const month = monthOf(today), currency = doc.settings.country === 'CA' ? 'CAD' : 'XOF', accounts = live(doc.accounts).length > 0, rec = live(doc.recurring)
  const steps: [string, boolean, () => void][] = [
    ['Créer un premier compte', accounts, () => show(<AccountForm />)],
    ['Régler les salaires', rec.some((r) => r.kind === 'revenu') || live(doc.entries).some((e) => e.kind === 'revenu'), () => show(<SalaryForm />)],
    ['Régler les charges habituelles', rec.some((r) => r.kind === 'depense'), () => show(<ChargesForm />)],
    ['Établir le budget du mois', CURRENCIES.some((c) => findBudget(doc, month, c)), () => show(<BudgetForm month={month} currency={currency} />)],
  ]
  const done = steps.filter((s) => s[1]).length
  if (done === steps.length || (hidden && accounts)) return null
  return <Section title="Mise en route" className="steps" action={accounts ? <button className="soft quiet" onClick={() => { localStorage.setItem(HIDDEN, '1'); setHidden(true) }}>Masquer</button> : undefined}>
    <ol>{steps.map(([t, ok, act], i) => <li key={t} className={ok ? 'ok' : ''}><button onClick={act} disabled={ok || (i > 0 && !accounts)}><i aria-hidden>{ok ? <Check /> : i + 1}</i><span><b>{t}</b>{ok && <small>Fait</small>}</span></button></li>)}</ol>
    {!accounts && <button className="soft wide" onClick={() => go('reglages')}>Reprendre une sauvegarde</button>}</Section>
}

export function Home() {
  const { doc, month, today, show, go, setMonth, session } = useApp()
  const now = monthOf(today), current = month === now
  const { v, six, series } = useMemo(() => {
    const months = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)), rows = [...new Set(months.map((m) => m.slice(0, 4)))].flatMap((y) => yearRows(doc, y, today))
    return { v: monthView(doc, month, today), series: month > now ? null : treasurySeries(doc, month, today),
      six: months.map((m) => { const r = rows.find((x) => x.label === m)!; return { month: m, received: r.received.total, spent: r.spent.total } }) }
  }, [doc, month, today, now])
  if (!live(doc.accounts).length) return <Steps />
  const list = current ? alerts(doc, today, session.demo) : [], goals = live(doc.goals).filter((g) => !g.archived), people = live(doc.members).filter((m) => !m.common)
  const budgets = CURRENCIES.flatMap((c) => { const b = findBudget(doc, month, c); return b ? [{ c, v: budgetView(doc, b) }] : [] })
  const next = [...v.bills.filter((b) => b.kind === 'depense').map((e) => ({ d: dueOf(e), n: <BillLine key={e.id} e={e} /> })), ...v.planned.filter((p) => p.recurring.kind === 'depense').map((p) => ({ d: p.date, n: <PlannedLine key={p.recurring.id + p.date} p={p} /> }))].sort((a, b) => a.d.localeCompare(b.d))
  return <>
    <Disputes /><Steps />
    <div className="board"><section className="hero"><div className="figures"><div><span>Trésorerie {current ? 'aujourd’hui' : month > now ? 'à ce jour' : 'fin de mois'}</span><strong className="big"><Secret><Total v={v.treasury} /></Secret></strong></div><EyeButton />
      <dl>{v.projection && <div><dt>Fin de mois estimée</dt><dd><Secret><Total v={v.projection} /></Secret></dd></div>}<div><dt>Reste à vivre constaté</dt><dd><Secret><Total v={v.livingActual} /></Secret></dd></div></dl></div>
      {series && <Veil><TreasuryLine points={series.points} currency={doc.settings.displayCurrency} /></Veil>}
      {series && series.missing.length > 0 && <p>La courbe exclut les comptes en {series.missing.map((c) => LABEL[c]).join(', ')}, faute de taux.</p>}</section>
      <div className="side-col"><div className="quick">
        <button onClick={() => show(<EntryForm key="d" kind="depense" />)}><i className="out"><BanknoteArrowUp /></i>Dépense</button><button onClick={() => show(<EntryForm key="r" kind="revenu" />)}><i className="in"><BanknoteArrowDown /></i>Revenu</button>
        <button onClick={() => show(<EntryForm key="f" kind="depense" preset={{ mode: 'impayee' }} />)}><i><ReceiptText /></i>Facture</button><button onClick={() => show(<TransferForm key="t" />)}><i><ArrowLeftRight /></i>Virement</button></div>
        {people.map((m) => <SalaryCard key={m.id} m={m} v={v} />)}</div></div>
    <RateNote v={[v.treasury, v.spent, v.received, v.savings, v.unused, v.investments]} />
    {list.length > 0 && <ul className="alerts" aria-label="Alertes">{list.map((a) => <li key={a.text} className={a.strong ? 'strong' : ''}><button onClick={() => go(a.view)}>{a.text}<span aria-hidden>›</span></button></li>)}</ul>}
    <div className="tiles"><Tile name="Revenus encaissés" v={v.received} /><Tile name="Dépenses payées" v={v.spent} /><Tile name="Factures impayées" v={v.unpaid} tone="soon" extra={atClose(v, month)} /><Tile name="Capacité d’épargne" v={v.savingCapacity} tone="soon" /></div>
    <details className="more"><summary>Tous les indicateurs du mois</summary><div className="tiles">
      <Tile name="Revenus attendus" v={v.expected} tone="soon" /><Tile name="Charges prévues" v={v.upcoming} tone="soon" /><Tile name="Reste à vivre prévu" v={v.livingForecast} tone="soon" />
      <Tile name="Épargne du mois" v={v.saved} extra={v.savingRate === null ? 'Taux non calculable' : <Secret>{String(v.savingRate).replace('.', ',')} % des revenus encaissés</Secret>} /></div></details>
    <div className="cols">
      <Section title="Où part l’argent" action={<button className="soft" onClick={() => go('bilan')}>Bilan</button>}><Ranking kind="depense" period={month} max={6} /></Section>
      <Section title="Budget du mois" action={<button className="soft" onClick={() => go('budget')}>Ouvrir</button>}>{budgets.length ? budgets.map(({ c, v: b }) => { const days = current ? daysBetween(today, lastDay(month)) + 1 : 0; return <div className="bar" key={c}><span>Dépensé <b>{format(b.actual, c)}</b> sur {format(b.revised, c)}</span><progress max={b.revised || 1} value={Math.max(0, b.actual)} className={b.left < 0 ? 'over' : ''} aria-label={'Budget ' + LABEL[c]} /><small className={b.left < 0 ? 'error' : ''}>{b.left < 0 ? 'Dépassement' : 'Reste'} {format(Math.abs(b.left), c)}{b.left > 0 && days > 0 && `, soit ${format(Math.floor(b.left / days), c)} par jour`}</small>
        {b.rows.some((r) => r.left !== 0 && r.actual * 100 >= r.revised * 85 && r.actual > 0) && <h3>Enveloppes à surveiller</h3>}{b.rows.filter((r) => r.left !== 0 && r.actual * 100 >= r.revised * 85 && r.actual > 0).slice(0, 4).map((r) => <button key={r.categoryId} className="line" onClick={() => go('journal', { categoryId: r.categoryId, paidIn: month })}><span>{doc.categories.find((x) => x.id === r.categoryId)?.name}</span><strong className={r.left < 0 ? 'error' : ''}>{r.left < 0 ? 'dépassé de ' : 'reste '}{format(Math.abs(r.left), c)}</strong></button>)}</div> }) : <><Empty>Aucun budget pour ce mois.</Empty>{month >= now && <button className="cta wide" onClick={() => show(<BudgetForm month={month} currency={doc.settings.country === 'CA' ? 'CAD' : 'XOF'} />)}>Établir le budget</button>}</>}</Section>
      <Section title="Entrées et sorties sur six mois">{sum(six.map((x) => x.received + x.spent)) ? <><Veil><FlowBars rows={six} currency={doc.settings.displayCurrency} selected={month} onPick={setMonth} /></Veil></> : <Empty>Le graphique apparaîtra avec vos premières opérations.</Empty>}</Section>
      <Section title="Prochaines charges" action={<button className="soft" onClick={() => go('charges')}>Tout voir</button>}>{next.length ? next.slice(0, 5).map((x) => x.n) : <Empty>Rien à payer sur {showMonth(month).toLowerCase()}.</Empty>}</Section>
      <Section title="Épargne et projets" className="span" action={<button className="soft" onClick={() => go('projets')}>Gérer</button>}>
        <div className="pairs"><div><small>Épargne</small><b><Secret><Total v={v.savings} /></Secret></b></div><div><small>Non utilisé</small><b><Secret><Total v={v.unused} /></Secret></b></div><div><small>Placements, capital</small><b><Secret><Total v={v.investments} /></Secret></b></div></div>
        <div className="goals">{goals.slice(0, 4).map((g) => <GoalLine key={g.id} g={g} />)}</div></Section>
    </div></>
}
