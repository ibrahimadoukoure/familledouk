/** Rapport du mois, à lire, imprimer ou enregistrer en PDF, et comparaisons entre périodes. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Printer } from 'lucide-react'
import { format, LABEL } from '../domain/money'
import { addMonths, lastDay, monthOf, showDate, showMonth, type Month } from '../domain/dates'
import { SOURCES } from '../domain/defaults'
import { monthReport, reportMonths } from '../domain/report'
import { average, compare, hasData, lastThree, monthsOf, period, type Compare } from '../domain/review'
import { live } from '../domain/engine'
import { Changes, Status } from './ticks'
import { Scroll as Wide } from './kit'
import { Empty, Section } from './parts'
import { EyeButton, Veil } from './secret'
import { useApp } from './state'

const pct = (n: number | null) => (n === null ? 'Non calculable' : String(n).replace('.', ',') + ' %')

/** Tableau large : sur téléphone, chaque ligne devient une petite fiche dont les valeurs portent le nom de leur colonne. */
function Scroll({ label, children }: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const heads = [...(box.current?.querySelectorAll('th') ?? [])].map((h) => h.textContent ?? ''); box.current?.querySelectorAll('tbody tr').forEach((r) => [...r.children].forEach((c, i) => c.setAttribute('data-label', heads[i] ?? ''))) })
  return <div className="stack" ref={box}><Wide label={label}>{children}</Wide></div>
}

export function ReportScreen() {
  const { doc, month, today, setMonth, hidden, go } = useApp(), months = useMemo(() => reportMonths(doc, today), [doc, today]), r = useMemo(() => monthReport(doc, month, today), [doc, month, today])
  const f = (n: number) => format(n, r.currency), p = r.p, s = p.savings, cat = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? '', years = [...new Set(months.map((m) => m.slice(0, 4)))]
  const dl = (rows: [string, number | string, string?][]) => <ul className="figlist">{rows.map(([l, n, c]) => <li key={l} className={c ?? ''}><span>{l}</span><b>{typeof n === 'number' ? f(n) : n}</b></li>)}</ul>
  const versus = (x: typeof r.previous, label: string) => x && <tr><td>{label}</td><td>{f(x.received)}</td><td>{f(x.spent)}</td><td>{f(x.unplanned)}</td><td>{f(x.saved)}</td></tr>
  const ended = month < monthOf(today), budgetId = live(doc.budgets).find((b) => b.month === month && b.currency === r.currency)?.id ?? ''
  if (month > monthOf(today) || !hasData(doc, month)) return <><Months {...{ months, years, month, setMonth }} /><Section title="Rapport financier"><Empty>Aucune donnée pour {showMonth(month).toLowerCase()}.</Empty></Section></>
  return <><Months {...{ months, years, month, setMonth }} />
    <article className="card report" id="rapport"><div className="sub"><div><h2>Rapport financier de {showMonth(month).toLowerCase()}</h2><small>Douk Family · montants en {LABEL[r.currency]} · {r.closed ? `mois clôturé${r.frozen ? ` le ${showDate(r.frozen.closedAt.slice(0, 10))}` : ''}` : ended ? 'mois terminé, non clôturé' : `situation au ${showDate(today)}, mois en cours`}</small></div>
      <span className="actions noprint"><EyeButton /><button className="cta small" disabled={hidden} onClick={() => window.print()}><Printer />Imprimer ou PDF</button></span></div>
      <Veil>
        {r.drift.length > 0 && <div className="note warn"><b>Corrigé depuis la clôture</b>{r.drift.map((d) => <div key={d.name}>{d.name} : {f(d.was)} à la clôture, {f(d.is)} aujourd’hui.</div>)}</div>}
        <div className="reportcols"><section><h3>Ouverture</h3>{dl([['Argent disponible', p.cashStart], ['Épargne', s.opening], ['Non utilisé, mis à part', p.unusedStart]])}</section>
          <section><h3>{ended ? 'Clôture' : 'À ce jour'}</h3>{dl([['Argent disponible', p.cash], ['Épargne', s.closing], ['Non utilisé, mis à part', p.unused], ['Total', p.cash + s.closing + p.unused]])}</section>
          <section><h3>Revenus</h3>{dl([['Prévus', p.incomePlanned], ['Reçus', p.received], ['Écart', p.received - p.incomePlanned, p.received < p.incomePlanned ? 'over' : '']])}</section>
          <section><h3>Budget</h3>{dl([['Initial', p.initial], ['Révisé', p.revised], ['Dépenses réelles', p.spent], [p.revised - p.spent < 0 ? 'Dépassement du budget' : 'Budget non consommé', Math.abs(p.revised - p.spent), p.revised - p.spent < 0 ? 'over' : ''], ['Consommation', pct(p.rate)]])}</section></div>
        <h3>Budget par poste</h3><Scroll label="Budget par poste"><table><thead><tr><th>Poste</th><th>Initial</th><th>Révisé</th><th>Réel</th><th>Écart</th><th>État</th></tr></thead><tbody>{r.lines.map((l) => <tr key={l.categoryId}><td>{l.name}</td><td>{f(l.initial)}</td><td>{f(l.revised)}</td><td>{f(l.actual)}</td><td className={l.gap > 0 ? 'error' : ''}>{l.gap > 0 ? '+ ' : ''}{f(l.gap)}{l.gapRate !== null && l.gapRate !== 0 && ` (${l.gapRate} %)`}</td><td><Status light={l.light} text={l.text} /></td></tr>)}
          {r.outside.map((o) => <tr key={'x' + o.categoryId}><td>{o.name}</td><td>{f(0)}</td><td>{f(0)}</td><td>{f(o.actual)}</td><td className="error">+ {f(o.actual)}</td><td>Hors budget</td></tr>)}</tbody>
          <tfoot><tr><td>Total</td><td>{f(p.initial)}</td><td>{f(p.revised)}</td><td>{f(p.spent)}</td><td className={p.spent > p.revised ? 'error' : ''}>{f(p.spent - p.revised)}</td><td /></tr></tfoot></table></Scroll>
        {r.changes.length > 0 && <><h3>Changements du budget en cours de mois</h3><Changes list={r.changes} budgetId={budgetId} /></>}
        <h3>Dépenses non prévues</h3>{p.v.unplanned.length ? <ul className="figlist">{p.v.unplanned.map((u) => <li key={u.id}><span>{u.title}<small>{cat(u.categoryId)}</small></span><b>{f(u.amount)}</b></li>)}<li className="end"><span>Total</span><b>{f(p.unplanned)}</b></li></ul> : <p>Aucune.</p>}
        <h3>Épargne</h3>{dl([['Objectif du mois', s.goal === null ? 'Non défini' : s.goal], ['Versements', s.deposits], ['Retraits', -s.withdrawn], ['Épargne nette du mois', s.net], ...(s.rate !== null ? [['Objectif réalisé', pct(s.rate)] as [string, string]] : []), ['À reconstituer', s.toRebuild]])}
        {s.list.length > 0 && <Scroll label="Utilisations de l’épargne"><table><thead><tr><th>Date</th><th>Motif</th><th>Destination</th><th>Montant</th><th>À reconstituer</th></tr></thead><tbody>{s.list.map((w) => <tr key={w.id + w.pocketId}><td>{showDate(w.date)}</td><td>{w.reason || 'À préciser'}</td><td>{w.destination}</td><td>{format(w.amount, w.currency)}</td><td>{w.toRebuild ? `${format(w.toRebuild, w.currency)}${w.rebuildBy ? ` avant le ${showDate(w.rebuildBy)}` : ''}` : 'Non'}</td></tr>)}</tbody></table></Scroll>}
        <h3>Engagements non réglés</h3>{r.unsettled.length ? <ul className="figlist">{r.unsettled.map((d) => <li key={d.key}><span>{d.title}<small>{showDate(d.date)}</small></span><b>{f(d.amount)}</b></li>)}</ul> : <p>Aucun.</p>}
        <h3>Rapprochement des comptes</h3><ul className="figlist">{r.checks.rows.map((x) => <li key={x.account.id} className={x.state === 'écart' ? 'over' : ''}><span>{x.account.name}<small>{x.check ? `solde réel du ${showDate(x.check.date)}` : 'solde réel non relevé'}</small></span><b>{x.state === 'écart' ? format(x.gap, x.account.currency) : x.state === 'juste' ? 'Juste' : 'À vérifier'}</b></li>)}<li className="end"><span>Écart non expliqué</span><b>{f(r.checks.unexplained)}</b></li></ul>
        <h3>Comparaison</h3>{r.previous || r.mean ? <Scroll label="Comparaison avec les mois précédents"><table><thead><tr><th>Période</th><th>Revenus</th><th>Dépenses</th><th>Non prévues</th><th>Épargne nette</th></tr></thead><tbody><tr><td>{showMonth(month)}</td><td>{f(p.received)}</td><td>{f(p.spent)}</td><td>{f(p.unplanned)}</td><td>{f(s.net)}</td></tr>{versus(r.previous, showMonth(addMonths(month, -1)))}{versus(r.mean, `Moyenne des ${lastThree(doc, month).length} mois précédents`)}</tbody></table></Scroll> : <p>Pas encore de mois précédent à comparer.</p>}
        <h3>Points de vigilance pour {showMonth(addMonths(month, 1)).toLowerCase()}</h3>{r.watch.length ? <ul className="watch">{r.watch.map((w) => <li key={w}>{w}</li>)}</ul> : <p>Aucun point particulier.</p>}
        {r.log.length > 0 && <><h3>Clôtures et réouvertures</h3><ul className="watch">{r.log.map((l) => <li key={l.id}>{new Date(l.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} : {l.action}{l.by && ` par ${l.by}`}{l.reason && `, ${l.reason}`}</li>)}</ul></>}
        <h3>Détail des dépenses</h3>{r.expenses.length ? <Scroll label="Détail des dépenses"><table className="wrap"><thead><tr><th>Date</th><th>Dépense</th><th>Poste</th><th>Source</th><th>Montant</th></tr></thead><tbody>{r.expenses.map((x, i) => <tr key={i}><td>{showDate(x.date)}</td><td>{x.entry.title}{x.entry.reason && x.entry.reason !== x.entry.title && <small>{x.entry.reason}</small>}</td><td>{cat(x.entry.categoryId)}</td><td>{x.entry.source ? SOURCES[x.entry.source] : ''}</td><td>{f(x.amount)}</td></tr>)}</tbody></table></Scroll> : <p>Aucune dépense.</p>}
      </Veil>
      {!r.closed && ended && r.currency === 'XOF' && <p className="noprint"><button className="soft" onClick={() => { go('simple'); setTimeout(() => document.getElementById('non-utilise')?.scrollIntoView(), 60) }}>Clôturer ce mois<ChevronRight /></button></p>}</article></>
}
/** Rapports rangés par année, puis par mois. */
function Months({ months, years, month, setMonth }: { months: Month[]; years: string[]; month: Month; setMonth: (m: Month) => void }) {
  const { doc } = useApp(), y = month.slice(0, 4), kept = new Set(live(doc.reports).map((r) => r.month)), shown = years.includes(y) ? y : years[0] ?? y
  return <div className="reportpick noprint"><label>Année<select value={shown} onChange={(e) => setMonth(months.find((m) => m.startsWith(e.target.value))!)}>{years.map((x) => <option key={x}>{x}</option>)}</select></label>
    <label>Rapport<select value={months.includes(month) ? month : ''} onChange={(e) => setMonth(e.target.value)}>{!months.includes(month) && <option value="">{showMonth(month)}</option>}{months.filter((m) => m.startsWith(shown)).map((m) => <option key={m} value={m}>{showMonth(m)}{kept.has(m) ? ', clôturé' : ''}</option>)}</select></label></div>
}

const KINDS = [['mois', 'Deux mois'], ['moyenne', 'Moyenne de 3 mois'], ['trimestre', 'Trimestre'], ['annee', 'Année']] as const
export function CompareScreen() {
  const { doc, month, today, go } = useApp(), c = doc.settings.displayCurrency, f = (n: number) => format(n, c), months = useMemo(() => reportMonths(doc, today).filter((m) => m !== month), [doc, today, month])
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>('mois'), [other, setOther] = useState(''), b = months.includes(other) ? other : months.find((m) => m < month) ?? months[0] ?? ''
  const q = (m: Month) => `${Math.floor((Number(m.slice(5)) - 1) / 3) + 1}e trimestre ${m.slice(0, 4)}`.replace('1e ', '1er ')
  const x = useMemo((): { c: Compare; a: string; b: string } | null => {
    const two = (l1: Month[], l2: Month[], a: string, k: string) => (l1.length && l2.length ? { c: compare(doc, period(doc, l1, today), period(doc, l2, today), ''), a, b: k } : null)
    if (kind === 'mois') return b ? two([month], [b], showMonth(month), showMonth(b)) : null
    if (kind === 'moyenne') { const l = lastThree(doc, month); return l.length ? { c: compare(doc, period(doc, [month], today), average(period(doc, l, today)), ''), a: showMonth(month), b: `Moyenne (${l.length} mois)` } : null }
    const back = kind === 'trimestre' ? addMonths(month, -3) : addMonths(month, -12)
    return kind === 'trimestre' ? two(monthsOf(doc, month, 'trimestre', today), monthsOf(doc, back, 'trimestre', today), q(month), q(back)) : two(monthsOf(doc, month, 'année', today), monthsOf(doc, back, 'année', today), month.slice(0, 4), back.slice(0, 4))
  }, [doc, month, b, kind, today])
  const alone = kind === 'trimestre' || kind === 'annee' ? monthsOf(doc, month, kind === 'annee' ? 'année' : 'trimestre', today) : []
  const rows: [string, (p: Compare['a']) => number][] = [['Revenus reçus', (p) => p.received], ['Budget révisé', (p) => p.planned], ['Dépenses réelles', (p) => p.spent], ['Non prévues', (p) => p.unplanned], ['Dépassements', (p) => p.over], ['Épargne nette', (p) => p.saved], ['Retraits d’épargne', (p) => p.withdrawn]]
  return <Section title="Comparer" action={<span className="actions"><EyeButton /><button className="soft" onClick={() => window.print()}>Imprimer ou PDF</button></span>}>
    <div className="dkpills" role="group" aria-label="Comparaison">{KINDS.map(([k, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}</div>
    {kind === 'mois' && months.length > 0 && <label className="field">Comparer {showMonth(month).toLowerCase()} avec<select value={b} onChange={(e) => setOther(e.target.value)}>{months.map((m) => <option key={m} value={m}>{showMonth(m)}</option>)}</select></label>}
    {x ? <Veil><Scroll label="Comparaison des périodes"><table><thead><tr><th>Montant</th><th>{x.a}</th><th>{x.b}</th><th>Écart</th></tr></thead><tbody>{rows.map(([l, g]) => <tr key={l}><td>{l}</td><td>{f(g(x.c.a))}</td><td>{f(g(x.c.b))}</td><td>{g(x.c.a) > g(x.c.b) ? '+ ' : ''}{f(g(x.c.a) - g(x.c.b))}</td></tr>)}</tbody></table></Scroll>
      <h3>Postes qui ont le plus changé</h3>{x.c.cats.filter((k) => k.gap).slice(0, 8).map((k) => <button className="line" key={k.categoryId} onClick={() => go('journal', { categoryId: k.categoryId, month })}><span><b>{k.name}</b><small>{f(k.a)} contre {f(k.b)}</small></span><strong className={k.gap > 0 ? 'error' : 'green'}>{k.gap > 0 ? '+ ' : ''}{f(k.gap)}</strong></button>)}{!x.c.cats.some((k) => k.gap) && <Empty>Aucun écart.</Empty>}</Veil>
      : alone.length ? <Veil><p>Pas de période précédente à comparer. {kind === 'annee' ? `Année ${month.slice(0, 4)}` : q(month)}, {alone.length} mois :</p><ul className="figlist">{(() => { const one = period(doc, alone, today); return rows.map(([l, g]) => <li key={l}><span>{l}</span><b>{f(g(one))}</b></li>) })()}</ul></Veil> : <Empty>Il faut au moins deux périodes enregistrées.</Empty>}
    {month === monthOf(today) && x && <p className="noprint"><small>{showMonth(month)} n’est pas terminé : ses montants vont jusqu’au {showDate(today < lastDay(month) ? today : lastDay(month))}.</small></p>}</Section>
}
