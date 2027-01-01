/** Rapprochement : le solde calculé face au solde lu sur le compte, l'écart, et des pistes pour l'expliquer. */
import { useMemo, useState } from 'react'
import { CircleAlert, CircleCheck, CircleDashed } from 'lucide-react'
import { format, parseAmount, toInput } from '../domain/money'
import { lastDay, monthOf, showDate, showMonth } from '../domain/dates'
import { balance, live } from '../domain/engine'
import { InvalidError } from '../domain/commands'
import { adjustCheck, checkView, gapOf, hints, recordCheck, type Hint } from '../domain/checks'
import type { Account } from '../domain/types'
import { amountAt } from '../domain/recurring'
import { EntryForm, PayForm } from './forms'
import { Amount, Check, Sheet, Text, useSubmit } from './kit'
import { Section } from './parts'
import { EyeButton, Secret } from './secret'
import { useApp } from './state'

export function ReconcileForm({ account, date: first }: { account: Account; date?: string }) {
  const { doc, today, show } = useApp(), { errors, busy, run } = useSubmit(), c = account.currency, f = (n: number) => format(n, c)
  const [date, setDate] = useState(first ?? today), known = live(doc.checks).find((x) => x.accountId === account.id && x.date === date)
  const [real, setReal] = useState(known ? toInput(known.real, c) : ''), [note, setNote] = useState(known?.note ?? ''), [adjust, setAdjust] = useState(false), [reason, setReason] = useState('')
  const n = real.trim() ? parseAmount(real, c) : null, expected = date <= today ? balance(doc, account, date) : 0, gap = n === null ? null : n - expected
  const clues = useMemo(() => { if (!gap || n === null) return []; try { const d = recordCheck(doc, { accountId: account.id, date, real: n, note: '' }, { today, now: new Date().toISOString() }); return hints(d, d.checks.find((x) => x.id === `releve-${account.id}-${date}`)!, today) } catch { return [] } }, [doc, account.id, date, n, gap, today])
  const open = (h: Hint) => {
    const e = doc.entries.find((x) => x.id === (h.ref ?? h.due))
    if (e) return show(h.due ? <PayForm key={e.id} entry={e} /> : <EntryForm key={e.id} kind={e.kind} entry={e} />)
    const [id, day] = (h.due ?? '').split('|'), recurring = doc.recurring.find((r) => r.id === id)
    if (recurring && day) show(<EntryForm key={h.due} kind={recurring.kind} planned={{ recurring, date: day, amount: amountAt(recurring, day) }} />)
  }
  const reachable = (h: Hint) => doc.entries.some((x) => x.id === (h.ref ?? h.due)) || !!h.due?.includes('|')
  return <Sheet title={`Rapprocher : ${account.name}`} submit={adjust && gap ? 'Enregistrer et ajuster' : 'Enregistrer le relevé'} errors={errors} busy={busy} onSubmit={() => void run((d, k) => {
    if (n === null) throw new InvalidError({ real: 'Indiquez le solde réel.' })
    const next = recordCheck(d, { accountId: account.id, date, real: n, note }, k), check = next.checks.find((x) => x.id === `releve-${account.id}-${date}`)!
    return adjust && gapOf(next, check) ? adjustCheck(next, check.id, reason, k) : next
  }, adjust && gap ? 'Relevé et ajustement enregistrés.' : gap ? `Relevé enregistré, écart de ${f(gap)} à expliquer.` : 'Compte juste : aucun écart.')}>
    <div className="withEye"><span>Solde calculé : <b><Secret>{f(expected)}</Secret></b></span><EyeButton /></div>
    <div className="two"><Amount label="Solde réel" name="real" currency={c} value={real} set={setReal} errors={errors} /><Text label="À la date du" name="date" type="date" value={date} set={setDate} errors={errors} /></div>
    {gap !== null && <p className={'note' + (gap ? ' warn' : '')} role="status">{gap ? <>Écart : <b>{f(gap)}</b>. {gap < 0 ? 'Il manque de l’argent sur le compte.' : 'Il y a plus d’argent que prévu.'}</> : 'Aucun écart.'}</p>}
    {clues.length > 0 && <><h3>Pistes</h3><ul className="clues">{clues.map((h) => <li key={h.key}><span>{h.text}</span>{reachable(h) && <button type="button" className="soft" onClick={() => open(h)}>Ouvrir</button>}</li>)}</ul></>}
    {!!gap && !clues.length && <p>Cherchez une opération oubliée, des frais ou un retrait. Une fois saisie, l’écart disparaît.</p>}
    <Text label="Note (facultative)" name="note" value={note} set={setNote} max={300} />
    {!!gap && <Check label="Accepter cet écart par un ajustement" value={adjust} set={setAdjust} />}
    {adjust && !!gap && <><Text label="Motif de l’ajustement" name="reason" value={reason} set={setReason} errors={errors} /><p>Un ajustement n’est ni une dépense ni un revenu. Il reste visible dans les opérations.</p></>}
  </Sheet>
}

const ICON = { 'juste': CircleCheck, 'écart': CircleAlert, 'à vérifier': CircleDashed }
export function Reconciliation() {
  const { doc, month, today, show, go } = useApp(), v = useMemo(() => checkView(doc, month, today), [doc, month, today]), f = (n: number) => format(n, v.currency)
  if (month > monthOf(today) || !v.rows.length) return null
  const end = lastDay(month) < today ? lastDay(month) : today
  return <Section title={`Rapprochement de ${showMonth(month).toLowerCase()}`} className="checks">
    <div className="totals"><div><small>Écart non expliqué</small><b className={v.unexplained ? 'error' : 'green'} data-gap>{f(v.unexplained)}</b></div><div><small>Comptes vérifiés</small><b>{v.checked} sur {v.rows.length}</b></div>{v.net !== v.unexplained && v.unexplained > 0 && <div><small>Écart net</small><b>{f(v.net)}</b></div>}{v.others.filter((o) => o.unexplained).map((o) => <div key={o.currency}><small>Écart</small><b className="error">{format(o.unexplained, o.currency)}</b></div>)}</div>
    {v.rows.map((r) => { const Icon = ICON[r.state]; return <button className="line" key={r.account.id} onClick={() => show(<ReconcileForm key={r.account.id} account={r.account} date={r.check && r.gap ? r.check.date : end} />)}><i className={'cat state ' + (r.state === 'juste' ? 'ok' : r.state === 'écart' ? 'bad' : '')} aria-hidden><Icon /></i><span><b>{r.account.name}</b><small>{r.check ? `Relevé du ${showDate(r.check.date)}` : 'Solde réel à relever'}{r.adjusted !== 0 && ` · ajusté de ${format(r.adjusted, r.account.currency)}`}</small></span><strong>{r.state === 'écart' ? <span className="error">{r.gap > 0 ? '+ ' : ''}{format(r.gap, r.account.currency)}</span> : r.state === 'juste' ? 'Juste' : 'À vérifier'}</strong></button> })}
    {v.adjustments.length > 0 && <button className="soft quiet" onClick={() => go('journal', { type: 'Ajustement' })}>Voir les ajustements ({v.adjustments.length})</button>}</Section>
}
/** Avant de clôturer : où en est l'écart du mois. Il n'empêche jamais la clôture. */
export function ReconcileHint() {
  const { doc, month, today, go } = useApp(), v = checkView(doc, month, today)
  if (v.done) return <p className="green">Comptes justes : 0 écart non expliqué.</p>
  return <p className="note warn">{v.unexplained ? `${format(v.unexplained, v.currency)} d’écart non expliqué entre les comptes et leurs soldes réels.` : 'Les soldes réels n’ont pas tous été relevés.'} <button type="button" className="soft" onClick={() => go('comptes')}>Rapprocher les comptes</button></p>
}
