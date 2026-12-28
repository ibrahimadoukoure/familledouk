/**
 * Graphique à explorer : trois lectures des mêmes opérations, dans la devise d'affichage.
 * Souris, doigt et clavier donnent les mêmes valeurs ; un tableau reprend chaque graphique.
 */
import { Fragment, useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { ChartNoAxesColumn, Table2 } from 'lucide-react'
import { format, sum, type Currency } from '../domain/money'
import { lastDay, monthOf, monthsBetween, showDate, showMonth, addMonths, daysBetween, type Month } from '../domain/dates'
import { breakdown, live } from '../domain/engine'
import { categoryMonths, lastMonths, monthFlows, pace, type MonthFlow } from '../domain/series'
import { compact, ticks, useWidth } from './charts'
import { CategoryIcon } from './icons'
import { Scroll } from './kit'
import { recall, remember } from '../services/remember'
import { EyeButton } from './secret'
import { useApp } from './state'

type Mode = 'flux' | 'poste' | 'rythme'
const MODES: [Mode, string][] = [['flux', 'Mois par mois'], ['poste', 'Par poste'], ['rythme', 'Rythme']]
const SPANS = [3, 6, 12] as const
const short = (m: Month, narrow: boolean) => new Date(m + '-01T00:00:00Z').toLocaleDateString('fr-FR', { month: narrow ? 'narrow' : 'short', timeZone: 'UTC' })
/** Écart face à une valeur de comparaison, écrit en toutes lettres : la couleur ne porte pas seule le sens. */
const gap = (n: number, c: Currency) => (n === 0 ? 'autant' : `${format(Math.abs(n), c)} de ${n > 0 ? 'plus' : 'moins'}`)

export function Explorer({ span: start = 6 }: { span?: (typeof SPANS)[number] }) {
  const { doc, today, month, setMonth, go } = useApp()
  const c = doc.settings.displayCurrency, now = monthOf(today)
  const [mode, pickMode] = useState<Mode>(() => MODES.find(([k]) => k === recall('graphique'))?.[0] ?? 'flux'), [span, pickSpan] = useState<number>(() => SPANS.find((n) => String(n) === recall('periode')) ?? start), [table, setTable] = useState(false), [picked, setPicked] = useState('')
  const setMode = (m: Mode) => { pickMode(m); remember('graphique', m) }, setSpan = (n: number) => { pickSpan(n); remember('periode', String(n)) }
  const months = useMemo(() => { const last = month > now || monthsBetween(month, now) >= span ? month : now; return lastMonths(last, span) }, [month, now, span])
  const flow = useMemo(() => monthFlows(doc, months, today), [doc, months, today])
  const ranking = useMemo(() => breakdown(doc, month, 'depense', 'top', today).filter((r) => r.value.total > 0), [doc, month, today])
  const cat = (id: string) => doc.categories.find((x) => x.id === id)
  // Le poste choisi reste choisi quand on change de mois, même s'il n'a rien coûté.
  const used = useMemo(() => { const ids = new Set(months.flatMap((m) => breakdown(doc, m, 'depense', 'top', today).map((r) => r.key))); return live(doc.categories).filter((x) => ids.has(x.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr')) }, [doc, months, today])
  const id = used.some((x) => x.id === picked) ? picked : ranking[0]?.key ?? used[0]?.id ?? ''
  if (!sum(flow.map((x) => x.received + x.spent))) return <section className="card explorer"><h2>Évolution</h2><p className="empty">Le graphique apparaîtra avec vos premières opérations.</p></section>
  const openCategory = (k: string) => { setPicked(k); setMode('poste') }
  const missing = flow.some((x) => x.missing)

  return <section className="card explorer" aria-label="Évolution">
    <div className="sub"><h2>Évolution</h2><span className="exptools">{mode === 'flux' && <EyeButton />}{mode !== 'rythme' && <span className="mini" role="group" aria-label="Période">{SPANS.map((n) => <button key={n} aria-pressed={span === n} aria-label={n + ' mois'} onClick={() => setSpan(n)}>{n} mois</button>)}</span>}
      <button className="icon" aria-pressed={table} aria-label={table ? 'Voir le graphique' : 'Voir le tableau'} title={table ? 'Voir le graphique' : 'Voir le tableau'} onClick={() => setTable(!table)}>{table ? <ChartNoAxesColumn /> : <Table2 />}</button></span></div>
    <div className="switcher" role="group" aria-label="Type de graphique">{MODES.map(([k, l]) => <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}</div>
    {mode === 'flux' && <Flux {...{ flow, c, month, setMonth, table }} />}
    {mode === 'flux' && !table && ranking.length > 0 && <><h3>Où est parti l’argent en {showMonth(month).toLowerCase()}</h3><Split rows={ranking.map((r) => ({ id: r.key, name: cat(r.key)?.name ?? '', value: r.value.total }))} c={c} onPick={openCategory} /></>}
    {mode === 'poste' && (id ? <Poste key={id} {...{ id, months, month, setMonth, c, table }} name={cat(id)?.name ?? ''} picker={<label className="exppick"><CategoryIcon doc={doc} id={id} /><select aria-label="Poste suivi" value={id} onChange={(e) => setPicked(e.target.value)}>{used.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>} onOpen={() => go('journal', { categoryId: id, paidIn: month })} /> : <p className="empty">Aucune dépense sur cette période.</p>)}
    {mode === 'rythme' && <Rythme key={month} {...{ month, table }} />}
    {missing && <p className="ratenote">Montants sans taux de change non comptés.</p>}
  </section>
}

interface Bar { value: number; className: string }
export interface Column { month: Month; bars: Bar[]; mark?: number | null; label: string; tip: ReactNode }
/** Barres par mois. Chaque colonne est un bouton ; le doigt peut glisser d'un mois à l'autre pour lire les valeurs. */
export function Columns({ cols, c, selected, onPick, average }: { cols: Column[]; c: Currency; selected: Month; onPick: (m: Month) => void; average?: number }) {
  const [ref, w] = useWidth(), [on, setOn] = useState<number | null>(null)
  const H = 224, L = 46, T = 14, B = 26, t = ticks(0, Math.max(1, ...cols.flatMap((x) => [...x.bars.map((b) => b.value), x.mark ?? 0])))
  const top = t.at(-1)!, y = (v: number) => T + (H - T - B) * (1 - Math.max(0, v) / top), band = (w - L) / cols.length, n = cols[0]!.bars.length, bar = Math.min(n > 1 ? 24 : 38, (band - 10) / n - 2)
  const shape = (x: number, v: number) => { const h = y(0) - y(v), r = Math.min(4, h, bar / 2); return h <= 0 ? '' : `M${x},${y(0)}V${y(v) + r}q0,-${r} ${r},-${r}h${bar - 2 * r}q${r},0 ${r},${r}V${y(0)}Z` }
  const move = (e: PointerEvent) => { const b = ref.current!.getBoundingClientRect(), k = Math.floor((e.clientX - b.left - L) / band); setOn(k >= 0 && k < cols.length ? k : null) }
  const key = (e: KeyboardEvent<SVGGElement>, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (d) { e.preventDefault(); (e.currentTarget.parentElement!.querySelectorAll<SVGGElement>('.hit')[i + d])?.focus() }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(cols[i]!.month) }
  }
  const at = on === null ? null : cols[on]
  return <div className="plot" ref={ref} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setOn(null)}>
    {w > 0 && <svg width={w} height={H} role="group" aria-label="Montants par mois. Flèches pour parcourir, Entrée pour afficher un mois.">
      {t.map((v) => <g key={v}><line x1={L} x2={w} y1={y(v)} y2={y(v)} className="gridline" /><text x={L - 7} y={y(v) + 4} textAnchor="end">{compact(v, c)}</text></g>)}
      {cols.map((x, i) => { const left = L + band * i, mid = left + band / 2, full = n * bar + (n - 1) * 2; return <Fragment key={x.month}><g role="button" tabIndex={x.month === selected || (i === cols.length - 1 && !cols.some((k) => k.month === selected)) ? 0 : -1} aria-pressed={x.month === selected} aria-label={x.label}
        className={'hit' + (x.month === selected ? ' sel' : '') + (on === i ? ' over' : '')} onFocus={(e) => e.currentTarget.matches(':focus-visible') && setOn(i)} onBlur={() => setOn(null)} onClick={() => onPick(x.month)} onKeyDown={(e) => key(e, i)}>
        <rect x={left + 1} y={2} width={Math.max(0, band - 2)} height={H - 4} rx={10} className="zone" />
        <g className="grow" style={{ animationDelay: i * 25 + 'ms', transformOrigin: `0 ${y(0)}px` }}>{x.bars.map((b, k) => <path key={k} d={shape(mid - full / 2 + k * (bar + 2), b.value)} className={b.className} />)}</g>
        {x.mark != null && <line x1={mid - bar / 2 - 5} x2={mid + bar / 2 + 5} y1={y(x.mark)} y2={y(x.mark)} className="mark" />}
        </g><text x={mid} y={H - 8} textAnchor="middle" className="tick" aria-hidden>{short(x.month, band < 36)}</text></Fragment> })}
      {!!average && <line x1={L} x2={w} y1={y(average)} y2={y(average)} className="mean" />}
    </svg>}
    {at && w > 0 && <Tip x={L + band * (on! + 0.5)} w={w} off={band / 2 + 4}><b>{showMonth(at.month)}</b>{at.tip}</Tip>}
  </div>
}
/** Écran large : à côté de la valeur lue. Écran étroit : au-dessus du tracé, pour n'être cachée ni par le doigt ni par le bord. */
const TIP = 256
const Tip = ({ x, w, off, children }: { x: number; w: number; off: number; children: ReactNode }) => <div className="tip" aria-hidden
  style={w < 2 * (TIP + off) ? { width: TIP, bottom: '100%', left: Math.max(0, Math.min(w - TIP, x - TIP / 2)) } : { top: 0, ...(x < w / 2 ? { left: x + off } : { right: w - x + off }) }}>{children}</div>
export const TipLine = ({ k, l, v }: { k?: string; l: string; v: string }) => <span>{k && <i className={'key ' + k} />}{l}<strong>{v}</strong></span>
export const Grid = ({ head, rows }: { head: string[]; rows: (string | number)[][] }) => <Scroll label={'Tableau : ' + head.join(', ')}><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r[0]}>{r.map((x, i) => <td key={i}>{x}</td>)}</tr>)}</tbody></table></Scroll>
const Fact = ({ k, l, v, s }: { k?: string; l: string; v: string; s: string }) => <div><span>{k && <i className={'key ' + k} />}{l}</span><b>{v}</b><small>{s}</small></div>

function Flux({ flow, c, month, setMonth, table }: { flow: MonthFlow[]; c: Currency; month: Month; setMonth: (m: Month) => void; table: boolean }) {
  const { doc, today, hidden } = useApp(), f = (n: number) => format(n, c)
  const [a, b] = useMemo(() => monthFlows(doc, [month, addMonths(month, -1)], today), [doc, month, today]) as [MonthFlow, MonthFlow]
  const than = (n: number, old: number) => (b.received + b.spent ? `${gap(n - old, c)} qu’en ${showMonth(b.month).split(' ')[0]!.toLowerCase()}` : 'Pas de mois précédent')
  // Revenus et épargne masqués : seules les dépenses sont tracées, le graphique ne laisse donc rien deviner.
  if (hidden) return table ? <Grid head={['Mois', 'Dépensé']} rows={flow.map((x) => [showMonth(x.month), f(x.spent)])} />
    : <><Columns {...{ c, onPick: setMonth, selected: month }} cols={flow.map((x) => ({ month: x.month, bars: [{ value: x.spent, className: 'bar-out' }], label: `${showMonth(x.month)} : dépensé ${f(x.spent)}. Afficher ce mois`, tip: <TipLine k="out" l="Dépensé" v={f(x.spent)} /> }))} />
      <div className="facts" aria-live="polite"><Fact k="out" l="Dépensé" v={f(a.spent)} s={than(a.spent, b.spent)} /></div></>
  if (table) return <Grid head={['Mois', 'Encaissé', 'Dépensé', 'Écart', 'Mis de côté']} rows={flow.map((x) => [showMonth(x.month), f(x.received), f(x.spent), f(x.received - x.spent), f(x.saved)])} />
  return <><Columns {...{ c, onPick: setMonth, selected: month }} cols={flow.map((x) => ({ month: x.month, bars: [{ value: x.received, className: 'bar-in' }, { value: x.spent, className: 'bar-out' }],
    label: `${showMonth(x.month)} : encaissé ${f(x.received)}, dépensé ${f(x.spent)}. Afficher ce mois`, tip: <><TipLine k="in" l="Encaissé" v={f(x.received)} /><TipLine k="out" l="Dépensé" v={f(x.spent)} /><TipLine l="Écart" v={f(x.received - x.spent)} /></> }))} />
    <div className="facts" aria-live="polite"><Fact k="in" l="Encaissé" v={f(a.received)} s={than(a.received, b.received)} /><Fact k="out" l="Dépensé" v={f(a.spent)} s={than(a.spent, b.spent)} /><Fact l="Mis de côté" v={f(a.saved)} s={than(a.saved, b.saved)} /></div></>
}

/** Part de chaque poste dans les dépenses du mois. Toucher un poste ouvre son évolution. */
function Split({ rows, c, onPick }: { rows: { id: string; name: string; value: number }[]; c: Currency; onPick: (id: string) => void }) {
  const [all, setAll] = useState(false), total = sum(rows.map((r) => r.value)), top = rows[0]!.value, shown = all ? rows : rows.slice(0, 4)
  return <div className="split">{shown.map((r) => <button key={r.id} onClick={() => onPick(r.id)}><span>{r.name}</span><i aria-hidden><i style={{ width: `${(r.value * 100) / top}%` }} /></i><b>{format(r.value, c)}</b><small>{Math.round((r.value * 100) / total)} %<span className="sr"> des dépenses, voir son évolution</span></small></button>)}
    {rows.length > 4 && <button className="splitmore" onClick={() => setAll(!all)}>{all ? 'Réduire' : `Voir ${rows.length - 4} autre${rows.length > 5 ? 's' : ''} poste${rows.length > 5 ? 's' : ''}`}</button>}</div>
}

function Poste({ id, name, months, month, setMonth, c, table, picker, onOpen }: { id: string; name: string; months: Month[]; month: Month; setMonth: (m: Month) => void; c: Currency; table: boolean; picker: ReactNode; onOpen: () => void }) {
  const { doc, today } = useApp(), f = (n: number) => format(n, c)
  const rows = useMemo(() => categoryMonths(doc, id, months, today), [doc, id, months, today]), [cur] = useMemo(() => categoryMonths(doc, id, [month], today), [doc, id, month, today])
  // Moyenne des mois terminés qui comptent une dépense : le mois en cours la fausserait.
  const past = rows.filter((r) => r.month < monthOf(today) && r.spent > 0), mean = past.length ? Math.round(sum(past.map((r) => r.spent)) / past.length) : 0
  return <>{picker}
    {table ? <Grid head={['Mois', 'Dépensé', 'Enveloppe', 'Écart']} rows={rows.map((r) => [showMonth(r.month), f(r.spent), r.budget === null ? 'Aucune' : f(r.budget), r.budget === null ? '' : f(r.budget - r.spent)])} />
      : <><Columns {...{ c, onPick: setMonth, selected: month, average: mean }} cols={rows.map((r) => ({ month: r.month, mark: r.budget, bars: [{ value: r.spent, className: r.budget !== null && r.spent > r.budget ? 'bar-over' : 'bar-out' }],
        label: `${showMonth(r.month)} : ${name}, ${f(r.spent)}${r.budget === null ? '' : ` sur une enveloppe de ${f(r.budget)}`}. Afficher ce mois`, tip: <><TipLine k="out" l="Dépensé" v={f(r.spent)} />{r.budget !== null && <TipLine k="env" l="Enveloppe" v={f(r.budget)} />}{mean > 0 && <TipLine l="Moyenne" v={f(mean)} />}</> }))} />
        <p className="legend"><span><i className="key out" />Dépensé</span>{rows.some((r) => r.budget !== null && r.spent > r.budget) && <span><i className="key over" />Enveloppe dépassée</span>}{rows.some((r) => r.budget !== null) && <span><i className="stroke env" />Enveloppe</span>}{mean > 0 && <span><i className="stroke meanline" />Moyenne des mois terminés</span>}</p></>}
    <div className="facts" aria-live="polite"><Fact l={showMonth(month)} v={f(cur!.spent)} s={mean ? `${gap(cur!.spent - mean, c)} que la moyenne` : 'Pas encore de moyenne'} />
      <Fact l="Enveloppe" v={cur!.budget === null ? 'Aucune' : f(cur!.budget)} s={cur!.budget === null ? 'À définir dans Budget' : cur!.budget >= cur!.spent ? `Reste ${f(cur!.budget - cur!.spent)}` : `Dépassée de ${f(cur!.spent - cur!.budget)}`} />
      <button className="soft" onClick={onOpen}>Voir les opérations</button></div></>
}

function Rythme({ month, table }: { month: Month; table: boolean }) {
  const { doc, today } = useApp(), c = doc.settings.displayCurrency, f = (n: number) => format(n, c)
  const { days, budget } = useMemo(() => pace(doc, month, today), [doc, month, today]), [ref, w] = useWidth(), [on, setOn] = useState<number | null>(null)
  const last = days.reduce((k, d, i) => (d.spent !== null ? i : k), -1), before = showMonth(addMonths(month, -1)).split(' ')[0]!.toLowerCase()
  if (last < 0) return <p className="empty">Ce mois n’a pas commencé.</p>
  if (table) return <Grid head={['Jour', 'Cumul dépensé', 'Cumul en ' + before]} rows={days.map((d) => [showDate(d.date), d.spent === null ? '' : f(d.spent), d.before === null ? '' : f(d.before)])} />
  const H = 224, L = 46, R = 12, T = 14, B = 26, values = days.flatMap((d) => [d.spent ?? 0, d.before ?? 0]), t = ticks(0, Math.max(1, budget ?? 0, ...values)), end = days.length - 1
  const x = (i: number) => L + ((w - L - R) * i) / end, y = (v: number) => T + (H - T - B) * (1 - v / t.at(-1)!)
  const path = (k: 'spent' | 'before', to: number) => days.slice(0, to + 1).map((d, i) => `${i ? 'H' + x(i) + 'V' : 'M' + x(0) + ','}${y(d[k]!)}`).join('')
  const at = on ?? last, d = days[at]!, real = days[last]!, left = budget === null ? null : budget - real.spent!, rest = month === monthOf(today) ? daysBetween(today, lastDay(month)) + 1 : 0
  const move = (e: PointerEvent) => { const b = ref.current!.getBoundingClientRect(); setOn(Math.max(0, Math.min(end, Math.round(((e.clientX - b.left - L) / (w - L - R)) * end)))) }
  const key = (e: KeyboardEvent) => { const s = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (s) { e.preventDefault(); setOn(Math.max(0, Math.min(end, at + s))) } }
  return <><div className="plot" ref={ref} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setOn(null)}>
    {w > 0 && <svg width={w} height={H} tabIndex={0} role="img" onKeyDown={key} onBlur={() => setOn(null)} aria-label={`Dépenses cumulées : ${f(real.spent!)} au ${showDate(real.date)}${budget === null ? '' : `, budget ${f(budget)}`}. Flèches gauche et droite pour lire chaque jour.`}>
      {t.map((v) => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} className="gridline" /><text x={L - 7} y={y(v) + 4} textAnchor="end">{compact(v, c)}</text></g>)}
      {budget !== null && <line x1={L} x2={w - R} y1={y(budget)} y2={y(budget)} className="mark" />}
      {days[0]!.before !== null && <path d={path('before', end)} className="line-before" />}
      <path d={`${path('spent', last)}V${y(0)}H${x(0)}Z`} className="area-out" /><path d={path('spent', last)} className="line-out" />
      <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="ruler" />{d.before !== null && <circle cx={x(at)} cy={y(d.before)} r={4} className="dot-before" />}{d.spent !== null && <circle cx={x(at)} cy={y(d.spent)} r={5} className="dot-out" />}
      {[0, 9, 19, end].map((k) => <text key={k} x={x(k)} y={H - 8} textAnchor={k === end ? 'end' : k ? 'middle' : 'start'}>{k + 1}</text>)}
    </svg>}
    {on !== null && w > 0 && <Tip x={x(at)} w={w} off={12}><b>{showDate(d.date)}</b>{d.spent !== null ? <TipLine k="out" l="Cumul" v={f(d.spent)} /> : <span>Jour à venir</span>}{d.before !== null && <TipLine k="old" l={'En ' + before} v={f(d.before)} />}{budget !== null && d.spent !== null && <TipLine k="env" l="Reste du budget" v={f(budget - d.spent)} />}</Tip>}</div>
    <p className="legend"><span><i className="stroke outline" />{showMonth(month).split(' ')[0]}</span>{days[0]!.before !== null && <span><i className="stroke old" />{before[0]!.toUpperCase() + before.slice(1)}</span>}{budget !== null && <span><i className="stroke env" />Budget du mois</span>}</p>
    <div className="facts"><Fact l={`Dépensé au ${showDate(real.date).slice(0, 5)}`} v={f(real.spent!)} s={real.before === null ? 'Pas de mois précédent' : `${gap(real.spent! - real.before, c)} qu’en ${before} à la même date`} />
      <Fact l="Budget du mois" v={budget === null ? 'Aucun' : f(budget)} s={left === null ? 'À définir dans Budget' : left < 0 ? `Dépassé de ${f(-left)}` : `Reste ${f(left)}${rest > 0 ? `, soit ${f(Math.floor(left / rest))} par jour` : ''}`} /></div></>
}
