/** Saisie d'un seul coup : une liste de salaires et de dépenses mensuelles, comparée aux montants déjà enregistrés. */
import { useMemo, useState } from 'react'
import { format } from '../domain/money'
import { addMonths, monthOf, showMonth, type Month } from '../domain/dates'
import { laterBudgets } from '../domain/start'
import { applyList, applyPaid, listTotal, readList } from '../domain/pastelist'
import { quickView } from '../domain/quick'
import { accountOptions, Check, Pick, Sheet, Text, useSubmit } from './kit'
import { useApp } from './state'

export function PasteList({ month }: { month: Month }) {
  const { doc, today } = useApp(), currency = doc.settings.displayCurrency, f = (n: number) => format(n, currency)
  const { errors, busy, run } = useSubmit()
  const accounts = accountOptions(doc).filter(([id]) => doc.accounts.find((a) => a.id === id)!.currency === currency)
  const [text, setText] = useState(''), [off, setOff] = useState<Record<string, boolean>>({}), [date, setDate] = useState(addMonths(monthOf(today), 1) + '-01'), [auto, setAuto] = useState(true), [accountId, setAccount] = useState(accounts[0]?.[0] ?? '')
  const read = useMemo(() => readList(doc, text, month, currency), [doc, text, month, currency])
  const rows = read.rows.filter((r) => r.current !== r.amount), same = read.rows.length - rows.length, picked = rows.filter((r) => !off[r.key]), fresh = picked.some((r) => r.kind === 'salaire' && r.current === null)
  // Un total plus faible que ce qui est enregistré retirerait des saisies : jamais choisi d'office.
  const all = read.paid.filter((r) => r.current !== r.amount), paid = month > monthOf(today) ? [] : all.filter((r) => !(off[r.key] ?? r.current > r.amount)), kept = read.paid.length - all.length
  const liquid = quickView(doc, month, today).accounts.map((a): [string, string] => [a.id, a.name]), [from, setFrom] = useState(liquid[0]?.[0] ?? '')
  const count = picked.length + paid.length
  const later = laterBudgets(doc, { month, currency })
  return <Sheet title="Coller ma liste" submit={count ? `Enregistrer ${count} montant${count > 1 ? 's' : ''}` : 'Enregistrer'} errors={errors} busy={busy} dirty={!!text}
    onSubmit={() => run((d, c) => { const planned = picked.length || !paid.length ? applyList(d, picked, { month, currency, date, accountId, auto }, c) : d; return paid.length ? applyPaid(planned, paid, { month, accountId: from }, c) : planned }, 'Montants enregistrés.')}>
    <div className="field"><label htmlFor="liste">Ma liste</label><textarea id="liste" rows={6} maxLength={3000} value={text} placeholder={'Salaire Monsieur : 300 000\nLoyer 80 000, eau 10 000'} onChange={(e) => setText(e.target.value)} /></div>
    {rows.length > 0 && <fieldset className="block"><legend>Prévu, {showMonth(month).toLowerCase()}</legend>{rows.map((r) => <label className="check" key={r.key}><input type="checkbox" checked={!off[r.key]} onChange={(e) => setOff({ ...off, [r.key]: !e.target.checked })} /><span>{r.name} : {f(r.amount)}<small>{r.current === null ? 'Nouveau' : `Enregistré aujourd’hui : ${f(r.current)}`} · lu « {r.said} »</small></span></label>)}</fieldset>}
    {all.length > 0 && <fieldset className="block"><legend>Payé ou reçu, {showMonth(month).toLowerCase()}</legend>{all.map((r) => <label className="check" key={r.key}><input type="checkbox" disabled={month > monthOf(today)} checked={paid.includes(r)} onChange={(e) => setOff({ ...off, [r.key]: !e.target.checked })} /><span>{r.name} : {f(r.amount)}<small>{r.current ? `Enregistré aujourd’hui : ${f(r.current)}` : 'Rien d’enregistré ce mois-ci'}</small></span></label>)}</fieldset>}
    {paid.length > 0 && liquid.length !== 1 && <Pick label="Payé avec" name="from" value={from} set={setFrom} errors={errors} empty={liquid.length ? undefined : 'Créez d’abord un compte'} options={liquid} />}
    {same + kept > 0 && <p>{same + kept === 1 ? 'Un montant inchangé.' : `${same + kept} montants inchangés.`}</p>}
    {read.unread.length > 0 && <p role="status" className="error">Non reconnu : {read.unread.join(' ; ')}.</p>}
    {fresh && <><Text label="Prochain versement des nouveaux salaires" name="date" type="date" value={date} set={setDate} errors={errors} />
      <Pick label="Versés sur" name="accountId" value={accountId} set={setAccount} errors={errors} empty={accounts.length ? undefined : 'Créez d’abord un compte'} options={accounts} /></>}
    {picked.some((r) => r.kind === 'salaire') && <Check label="Reçus automatiquement le jour de la paie" value={auto} set={setAuto} />}
    {listTotal(read.rows) > 0 && <p className="note">Dépenses prévues lues : <b>{f(listTotal(read.rows))}</b>.{later.length > 0 && ' Mois suivants compris.'}</p>}
  </Sheet>
}
