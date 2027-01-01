/** Clôture du mois vers la Cagnotte, sur « Mon mois ». */
import { useMemo, useState, type FormEvent } from 'react'
import { format, LABEL, parseAmount, toInput } from '../domain/money'
import { addMonths, monthOf, showMonth } from '../domain/dates'
import { monthBalance, quickView } from '../domain/quick'
import { availableFor, awaitingClosure, awaitingOver, closeMonth, closureOf, closureView, reopenMonth } from '../domain/pots'
import { AmountInput } from './amount'
import { ReconcileHint } from './reconcile'
import { Secret } from './secret'
import { useApp } from './state'

/** Bilan du mois : toutes les dépenses, prévues ou non, déduites une fois du budget total. Il reste affiché après la clôture. */
export function Balance() {
  const { doc, month, today } = useApp(), v = useMemo(() => quickView(doc, month, today), [doc, month, today]), now = monthOf(today)
  if (month > now || !v.budget || (v.budget === 'repris' && month < now)) return null
  const b = monthBalance(doc, v), f = (n: number) => format(n, v.currency), over = b.left < 0
  return <section className="dkpanel dkbalance" id="bilan-mois"><h2>Bilan de {showMonth(month).toLowerCase()}</h2>
    <ul><li><span>Budget du mois</span><b>{f(b.budget)}</b></li><li><span>Dépenses prévues</span><b>{f(-b.planned)}</b></li><li><span>Dépenses en plus</span><b>{f(-b.extra)}</b></li>
      <li className={'end' + (over ? ' over' : '')}><span>{over ? 'Budget dépassé de' : 'Reste du budget'}</span><b>{f(Math.abs(b.left))}</b></li>
      {b.awaited > 0 && <li><span>Charges fixes et factures à régler</span><b>{f(b.awaited)}</b></li>}</ul></section>
}

/** Rappel du mois précédent, tant qu'il n'est pas clôturé : argent non utilisé, ou budget dépassé. */
export function Pots() {
  const { doc, month, today, setMonth } = useApp(), last = addMonths(monthOf(today), -1), unused = awaitingClosure(doc, last, today), over = unused ? 0 : awaitingOver(doc, last, today)
  if ((!unused && !over) || month === last) return null
  return <section className="dkpanel" id="cloture"><p>En {showMonth(last).toLowerCase()}, {unused ? `${format(unused, 'XOF')} non utilisés.` : `budget dépassé de ${format(over, 'XOF')}.`}</p><button className="soft" onClick={() => { setMonth(last); document.getElementById('bilan-mois')?.scrollIntoView() }}>Voir et clôturer {showMonth(last).toLowerCase()}</button></section>
}

export function Closure() {
  const { doc, month, today, mutate, go } = useApp(), [why, setWhy] = useState('')
  const c = closureView(doc, month, today), done = closureOf(doc, month)
  const [picked, setPicked] = useState<Record<string, boolean>>({}), [typed, setTyped] = useState<string | null>(null), [account, setAccount] = useState(''), [error, setError] = useState(''), [open, setOpen] = useState(false)
  if (month > monthOf(today) || c.currency !== 'XOF' || (!done && !c.hasBudget)) return null
  const name = showMonth(month).toLowerCase(), f = (n: number) => format(n, 'XOF')
  if (done) return <section className="dkextra"><p>{showMonth(month)} est clôturé{done.received ? ` : ${f(done.received)} mis dans la Cagnotte` : ', sans versement dans la Cagnotte'}.</p>
    <span className="actions"><button className="soft" onClick={() => go('bilan', { text: 'rapport' })}>Voir le rapport</button>{!open && <button className="soft quiet" onClick={() => setOpen(true)}>Rouvrir le mois</button>}</span>
    {open && <form onSubmit={async (e) => { e.preventDefault(); if (!why.trim()) return setError('Indiquez pourquoi vous rouvrez ce mois.'); const x = await mutate((d, k) => reopenMonth(d, month, k, why), 'Mois rouvert.'); setError(x ? Object.values(x)[0]! : ''); if (!x) { setWhy(''); setOpen(false) } }} noValidate>
      {done.received > 0 && <p>Les {f(done.received)} reviennent sur le compte.</p>}<label>Motif de la réouverture<input maxLength={120} value={why} onChange={(e) => setWhy(e.target.value)} /></label>{error && <p role="alert" className="error">{error}</p>}
      <span className="actions"><button className="cta small">Rouvrir</button><button type="button" className="soft" onClick={() => { setOpen(false); setError('') }}>Annuler</button></span></form>}</section>
  const on = (id: string, keep: boolean) => picked[id] ?? !keep
  const released = c.rests.filter((r) => on(r.id, r.keep))
  const from = c.accounts.find((a) => a.id === account) ?? [...c.accounts].sort((a, b) => availableFor(doc, b.id, month, today) - availableFor(doc, a.id, month, today))[0]
  const available = from ? availableFor(doc, from.id, month, today) : 0
  const unused = released.reduce((s, r) => s + r.left, 0), suggested = Math.max(0, Math.min(unused - c.over, available))
  const amount = typed ?? (suggested ? toInput(suggested, 'XOF') : '')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const n = !amount.trim() && !suggested ? 0 : parseAmount(amount, 'XOF')
    if (n === null || n < 0 || (n > 0 && !from)) return setError('Indiquez le montant à mettre dans la Cagnotte.')
    const why = await mutate((d, k) => closeMonth(d, { month, fromId: from?.id ?? '', amount: n, released: released.map((r) => r.id) }, k), `${showMonth(month)} clôturé${n ? ` : ${f(n)} dans la Cagnotte` : ''}.`)
    setError(why ? Object.values(why)[0]! : '')
    if (!why) { setTyped(null); setOpen(false) }
  }
  return <section className="dkextra"><button className="soft wide" aria-expanded={open} onClick={() => setOpen(!open)}>Clôturer {name}</button>
    {open && <form onSubmit={submit} noValidate>
      {c.rests.map((r) => <label className="check" key={r.id}><input type="checkbox" checked={on(r.id, r.keep)} onChange={(e) => { setPicked({ ...picked, [r.id]: e.target.checked }); setTyped(null) }} />{r.name} : {f(r.left)}</label>)}
      {!c.rests.length && <p>Tous les postes prévus ont été dépensés.</p>}
      <p>Non dépensé {f(unused)}, moins {f(c.over)} de dépassements : {unused < c.over ? `dépassement de ${f(c.over - unused)}` : `${f(unused - c.over)} à mettre de côté`}. Disponible sur le compte : <Secret>{f(available)}</Secret>.</p>
      {c.accounts.length > 1 && <label>Compte<select value={from?.id} onChange={(e) => { setAccount(e.target.value); setTyped(null) }}>{c.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
      <label>Montant pour la Cagnotte en {LABEL.XOF}<AmountInput currency="XOF" value={amount} set={(t) => { setTyped(t); setError('') }} /></label>
      <ReconcileHint />
      {error && <p role="alert" className="error">{error}</p>}
      <button className="cta">Confirmer la clôture</button></form>}
  </section>
}
