/** Épargne, Cagnotte et clôture du mois, sur « Mon mois ». */
import { useState, type FormEvent } from 'react'
import { format, LABEL, parseAmount, toInput } from '../domain/money'
import { addMonths, monthOf, showMonth } from '../domain/dates'
import { balance, live } from '../domain/engine'
import { LIQUID } from '../domain/defaults'
import { availableFor, awaitingClosure, CAGNOTTE, closeMonth, closureOf, closureView, coverage, reopenMonth, startAutoSave, stopAutoSave } from '../domain/pots'
import { AmountInput } from './amount'
import { ask as confirmed } from './ask'
import { useApp } from './state'

export function Pots() {
  const { doc, month, today, mutate, setMonth } = useApp()
  const rule = doc.settings.autoSave, people = live(doc.members).filter((m) => !m.common)
  const stores = live(doc.accounts).filter((a) => a.id !== CAGNOTTE && a.currency === 'XOF' && !LIQUID.includes(a.type) && !a.archived)
  const [who, setWho] = useState('mem-1'), [where, setWhere] = useState(stores.find((a) => a.type === 'epargne' && !live(doc.goals).some((g) => g.accountId === a.id))?.id ?? ''), [error, setError] = useState('')
  const person = people.find((m) => m.id === (rule?.memberId ?? who)) ?? people[0]
  const saving = stores.reduce((s, a) => s + balance(doc, a, today), 0), pot = live(doc.accounts).find((a) => a.id === CAGNOTTE)
  const last = addMonths(monthOf(today), -1), unused = awaitingClosure(doc, last, today), cover = coverage(doc, month, today)
  const start = async () => {
    const why = await mutate((d, c) => startAutoSave(d, person!.id, where, c), `Le salaire de ${person!.name} ira désormais à l’épargne, à partir de ce mois.`)
    setError(why ? Object.values(why)[0]! : '')
  }
  return <section className="dkpanel" id="epargne"><h2>Épargne et Cagnotte</h2>
    <div className="pairs"><div><small>Épargne</small><b>{format(saving, 'XOF')}</b></div><div><small>Cagnotte, restes des mois clôturés</small><b>{format(pot ? balance(doc, pot, today) : 0, 'XOF')}</b></div></div>
    {unused > 0 && month !== last && <div className="note"><p>En {showMonth(last).toLowerCase()}, {format(unused, 'XOF')} prévus n’ont pas été dépensés.</p><button className="soft" onClick={() => { setMonth(last); document.getElementById('cocher')?.scrollIntoView() }}>Voir et clôturer {showMonth(last).toLowerCase()}</button></div>}
    {cover && <p className={cover.left < 0 ? 'error' : ''}>{showMonth(month)} : {format(cover.needs, 'XOF')} de dépenses pour {format(cover.funds, 'XOF')} de revenus hors épargne. {cover.left < 0 ? `Il manquerait ${format(-cover.left, 'XOF')}.` : `Il resterait ${format(cover.left, 'XOF')}.`}</p>}
    {rule ? <><p>Dès qu’il est reçu, le salaire de {person?.name} passe sur « {doc.accounts.find((a) => a.id === rule.accountId)?.name} ». Les dépenses courantes se paient avec les autres revenus.</p>
      <button className="soft quiet" onClick={async () => { if (await confirmed('Arrêter l’épargne automatique ? Les virements déjà faits restent.', 'Arrêter')) void mutate((d) => stopAutoSave(d), 'Épargne automatique arrêtée.') }}>Arrêter l’épargne automatique</button></>
      : person && <><p>Le salaire choisi ira à l’épargne dès sa réception, y compris celui déjà reçu ce mois-ci.</p>
        <label>Salaire à épargner<select value={person.id} onChange={(e) => setWho(e.target.value)}>{people.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <label>Compte d’épargne<select value={where} onChange={(e) => setWhere(e.target.value)}>{stores.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}<option value="">Nouveau compte « Épargne du foyer »</option></select></label>
        {error && <p role="alert" className="error">{error}</p>}
        <button className="cta wide" onClick={() => void start()}>Mettre ce salaire en épargne</button></>}
  </section>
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
      <p>Cochez ce qui ne sera pas dépensé. Une charge encore à payer doit rester décochée.</p>
      {c.rests.map((r) => <label className="check" key={r.id}><input type="checkbox" checked={on(r.id, r.keep)} onChange={(e) => { setPicked({ ...picked, [r.id]: e.target.checked }); setTyped(null) }} />{r.name} : {f(r.left)}</label>)}
      {!c.rests.length && <p>Tous les postes prévus ont été dépensés.</p>}
      <p>Non dépensé {f(unused)}, moins les dépassements et dépenses hors budget {f(c.over)}. Disponible sur le compte : {f(available)}.</p>
      {c.accounts.length > 1 && <label>Compte<select value={from?.id} onChange={(e) => { setAccount(e.target.value); setTyped(null) }}>{c.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
      <label>Montant pour la Cagnotte en {LABEL.XOF}<AmountInput currency="XOF" value={amount} set={(t) => { setTyped(t); setError('') }} /></label>
      {month === monthOf(today) && <small>Le mois n’est pas fini : vous pourrez le rouvrir si une dépense arrive.</small>}
      {error && <p role="alert" className="error">{error}</p>}
      <button className="cta">Confirmer la clôture</button></form>}
  </section>
}
