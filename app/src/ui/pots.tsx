/** Clôture du mois vers la Cagnotte, sur « Mon mois ». */
import { useState, type FormEvent } from 'react'
import { format, LABEL, parseAmount, toInput } from '../domain/money'
import { addMonths, monthOf, showMonth } from '../domain/dates'
import { availableFor, awaitingClosure, closeMonth, closureOf, closureView, reopenMonth } from '../domain/pots'
import { AmountInput } from './amount'
import { ask as confirmed } from './ask'
import { Secret } from './secret'
import { useApp } from './state'

/** Rappel du mois précédent, seulement s'il reste de l'argent prévu et non dépensé à mettre dans la Cagnotte. */
export function Pots() {
  const { doc, month, today, setMonth } = useApp(), last = addMonths(monthOf(today), -1), unused = awaitingClosure(doc, last, today)
  if (!unused || month === last) return null
  return <section className="dkpanel" id="cloture"><p>En {showMonth(last).toLowerCase()}, {format(unused, 'XOF')} non utilisés.</p><button className="soft" onClick={() => { setMonth(last); document.getElementById('non-utilise')?.scrollIntoView() }}>Voir et clôturer {showMonth(last).toLowerCase()}</button></section>
}

export function Closure() {
  const { doc, month, today, mutate } = useApp()
  const c = closureView(doc, month, today), done = closureOf(doc, month)
  const [picked, setPicked] = useState<Record<string, boolean>>({}), [typed, setTyped] = useState<string | null>(null), [account, setAccount] = useState(''), [error, setError] = useState(''), [open, setOpen] = useState(false)
  if (month > monthOf(today) || c.currency !== 'XOF' || (!done && !c.hasBudget)) return null
  const name = showMonth(month).toLowerCase(), f = (n: number) => format(n, 'XOF')
  if (done) return <section className="dkextra"><p>{showMonth(month)} est clôturé : {f(done.received)} mis dans la Cagnotte.</p>
    <button className="soft" onClick={async () => { if (await confirmed(`Rouvrir ${name} ? Les ${f(done.received)} reviennent sur le compte.`, 'Rouvrir')) void mutate((d, k) => reopenMonth(d, month, k), 'Mois rouvert.') }}>Rouvrir le mois</button></section>
  const on = (id: string, keep: boolean) => picked[id] ?? !keep
  const released = c.rests.filter((r) => on(r.id, r.keep))
  const from = c.accounts.find((a) => a.id === account) ?? [...c.accounts].sort((a, b) => availableFor(doc, b.id, month, today) - availableFor(doc, a.id, month, today))[0]
  const available = from ? availableFor(doc, from.id, month, today) : 0
  const unused = released.reduce((s, r) => s + r.left, 0), suggested = Math.max(0, Math.min(unused - c.over, available))
  const amount = typed ?? (suggested ? toInput(suggested, 'XOF') : '')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const n = parseAmount(amount, 'XOF')
    if (!from || !n || n < 0) return setError('Indiquez le montant à mettre dans la Cagnotte.')
    const why = await mutate((d, k) => closeMonth(d, { month, fromId: from.id, amount: n, released: released.map((r) => r.id) }, k), `${showMonth(month)} clôturé : ${f(n)} dans la Cagnotte.`)
    setError(why ? Object.values(why)[0]! : '')
    if (!why) { setTyped(null); setOpen(false) }
  }
  return <section className="dkextra"><button className="soft wide" aria-expanded={open} onClick={() => setOpen(!open)}>Clôturer {name}</button>
    {open && <form onSubmit={submit} noValidate>
      {c.rests.map((r) => <label className="check" key={r.id}><input type="checkbox" checked={on(r.id, r.keep)} onChange={(e) => { setPicked({ ...picked, [r.id]: e.target.checked }); setTyped(null) }} />{r.name} : {f(r.left)}</label>)}
      {!c.rests.length && <p>Tous les postes prévus ont été dépensés.</p>}
      <p>Non dépensé {f(unused)}, moins les dépassements et dépenses hors budget {f(c.over)}. Disponible sur le compte : <Secret>{f(available)}</Secret>.</p>
      {c.accounts.length > 1 && <label>Compte<select value={from?.id} onChange={(e) => { setAccount(e.target.value); setTyped(null) }}>{c.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
      <label>Montant pour la Cagnotte en {LABEL.XOF}<AmountInput currency="XOF" value={amount} set={(t) => { setTyped(t); setError('') }} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="cta">Confirmer la clôture</button></form>}
  </section>
}
