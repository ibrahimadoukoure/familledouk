/** Graphiques SVG sans dépendance. Chaque valeur est aussi lisible au clavier et dans un tableau. */
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { format, type Currency } from '../domain/money'
import { showDate, showMonth, type Month } from '../domain/dates'
import type { Point } from '../domain/series'

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null), seen = useRef<HTMLDivElement | null>(null), eye = useRef<ResizeObserver | null>(null), [w, setW] = useState(0)
  // Le graphique peut apparaître après coup (mois sans donnée, retour du tableau) : on suit l'élément présent à chaque rendu.
  useEffect(() => {
    if (seen.current === ref.current) return
    eye.current ??= new ResizeObserver((l) => setW(Math.round(l.at(-1)!.contentRect.width)))
    eye.current.disconnect(); seen.current = ref.current
    if (ref.current) eye.current.observe(ref.current)
  })
  useEffect(() => () => { eye.current?.disconnect(); eye.current = null; seen.current = null }, [])
  return [ref, w] as const
}
/** Graduations rondes couvrant [min, max], zéro compris. */
export function ticks(min: number, max: number, n = 4): number[] {
  const lo = Math.min(0, min), hi = Math.max(0, max), raw = (hi - lo || 1) / n
  const p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 2.5, 5, 10].find((m) => m * p >= raw)! * p)
  const out: number[] = []
  for (let v = Math.floor(lo / step) * step; v < hi + step || out.length < 2; v += step) out.push(v)
  return out
}
export function compact(minor: number, c: Currency): string {
  const v = c === 'CAD' ? minor / 100 : minor, a = Math.abs(v)
  const s = a >= 1e6 ? `${+(a / 1e6).toFixed(2)} M` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)} k` : String(+a.toFixed(2))
  return (v < 0 ? '−' : '') + s.replace('.', ',')
}

export interface FlowMonth { month: Month; received: number; spent: number }
export function FlowBars({ rows, currency, selected, onPick }: { rows: FlowMonth[]; currency: Currency; selected: Month; onPick: (m: Month) => void }) {
  const [ref, w] = useWidth(), [on, setOn] = useState<Month | null>(null)
  const H = 210, L = 46, B = 26, T = 10, t = ticks(0, Math.max(1, ...rows.flatMap((r) => [r.received, r.spent])))
  const top = t.at(-1)!, y = (v: number) => T + (H - T - B) * (1 - v / top), band = (w - L) / rows.length, bar = Math.min(22, (band - 14) / 2)
  const rect = (x: number, v: number) => { const h = y(0) - y(v), r = Math.min(4, h); return h <= 0 ? '' : `M${x},${y(0)}V${y(v) + r}q0,-${r} ${r},-${r}h${bar - 2 * r}q${r},0 ${r},${r}V${y(0)}Z` }
  const focus = rows.find((r) => r.month === (on ?? selected)) ?? rows.at(-1)!
  return <figure className="chart">
    <figcaption><span className="readout" aria-live="polite"><b>{showMonth(focus.month)}</b><span><i className="key in" />Encaissé <strong>{format(focus.received, currency)}</strong></span><span><i className="key out" />Dépensé <strong>{format(focus.spent, currency)}</strong></span></span></figcaption>
    <div ref={ref}>{w > 0 && <svg width={w} height={H} role="group" aria-label="Encaissé et dépensé par mois">
      {t.map((v) => <g key={v}><line x1={L} x2={w} y1={y(v)} y2={y(v)} className="gridline" /><text x={L - 7} y={y(v) + 4} textAnchor="end">{compact(v, currency)}</text></g>)}
      {rows.map((r, i) => { const x = L + band * i, mid = x + band / 2; return <Fragment key={r.month}><g role="button" tabIndex={0} aria-label={`${showMonth(r.month)} : encaissé ${format(r.received, currency)}, dépensé ${format(r.spent, currency)}. Afficher ce mois`}
        className={'hit' + (r.month === selected ? ' sel' : '')} onPointerEnter={() => setOn(r.month)} onPointerLeave={() => setOn(null)} onFocus={() => setOn(r.month)} onBlur={() => setOn(null)} onClick={() => onPick(r.month)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(r.month) } }}>
        <rect x={x + 2} y={0} width={band - 4} height={H} rx={8} className="zone" /><path d={rect(mid - bar - 1, r.received)} className="bar-in" /><path d={rect(mid + 1, r.spent)} className="bar-out" /></g>
        <text x={mid} y={H - 8} textAnchor="middle" className="tick" aria-hidden>{new Date(r.month + '-01T00:00:00Z').toLocaleDateString('fr-FR', { month: band < 34 ? 'narrow' : 'short', timeZone: 'UTC' })}</text></Fragment> })}
    </svg>}</div>
  </figure>
}

export function TreasuryLine({ points, currency }: { points: Point[]; currency: Currency }) {
  const [ref, w] = useWidth(), [i, setI] = useState<number | null>(null)
  if (points.length < 2) return <div ref={ref} />
  const H = 168, L = 46, B = 22, T = 12, R = 10, values = points.map((p) => p.value)
  const t = ticks(Math.min(...values), Math.max(...values), 3), lo = t[0]!, hi = t.at(-1)!
  const x = (k: number) => L + ((w - L - R) * k) / (points.length - 1), y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo))
  const path = (from: number, to: number) => points.slice(from, to + 1).map((p, k) => `${k ? 'H' + x(from + k) + 'V' : 'M' + x(from) + ','}${y(p.value)}`).join('')
  const now = points.filter((p) => !p.forecast).length - 1, last = points.length - 1, at = i ?? Math.max(0, now), p = points[at]!
  const move = (e: PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); setI(Math.max(0, Math.min(last, Math.round(((e.clientX - b.left - L) / (w - L - R)) * last)))) }
  const key = (e: KeyboardEvent) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); setI(Math.max(0, Math.min(last, at + d))) } }
  return <figure className="chart dark">
    <figcaption><span className="readout" aria-live="polite"><span>{showDate(p.date)}{p.forecast ? ' · prévision' : ''}</span><strong>{format(p.value, currency)}</strong></span></figcaption>
    <div ref={ref}>{w > 0 && <svg width={w} height={H} tabIndex={0} role="img" aria-label={`Trésorerie du mois, de ${format(points[0]!.value, currency)} à ${format(points[last]!.value, currency)}. Flèches gauche et droite pour lire chaque jour.`}
      onPointerMove={move} onPointerDown={move} onPointerLeave={() => setI(null)} onKeyDown={key} onBlur={() => setI(null)}>
      {t.map((v) => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} className="gridline" /><text x={L - 7} y={y(v) + 4} textAnchor="end">{compact(v, currency)}</text></g>)}
      {now >= 0 && <><path d={`${path(0, now)}V${y(Math.max(lo, 0))}H${x(0)}Z`} className="area" /><path d={path(0, now)} className="line-real" /></>}
      {now < last && <path d={path(Math.max(0, now), last)} className="line-plan" />}
      <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="cross" /><circle cx={x(at)} cy={y(p.value)} r={5} className="dot" />
      {[0, Math.floor(last / 2), last].map((k) => <text key={k} x={x(k)} y={H - 5} textAnchor={k === 0 ? 'start' : k === last ? 'end' : 'middle'}>{Number(points[k]!.date.slice(8))}</text>)}
    </svg>}</div>
    {now < last && <p className="legend"><i className="stroke" />Réel<i className="stroke dash" />Prévision</p>}
  </figure>
}
