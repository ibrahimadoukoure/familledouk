/** Simulateur : il calcule, il n'enregistre rien. La dépense ne s'écrit que depuis sa propre fiche, après validation. */
import { useMemo, useState } from 'react'
import { CircleCheck, CircleX, TriangleAlert } from 'lucide-react'
import { canAfford } from '../domain/afford'
import { isUnused, LIQUID } from '../domain/defaults'
import { live } from '../domain/engine'
import { format, LABEL, parseAmount } from '../domain/money'
import { lastDay, showMonth } from '../domain/dates'
import { EntryForm } from './forms'
import { Amount, categoryOptions, Pick, Sheet, Text } from './kit'
import { EyeButton, Secret } from './secret'
import { useApp } from './state'

const ICON = { oui: CircleCheck, prudence: TriangleAlert, non: CircleX }
export function AffordForm() {
  const { doc, today, show } = useApp(), c = doc.settings.displayCurrency, f = (n: number) => format(n, c)
  const accounts = live(doc.accounts).filter((a) => a.currency === c && !a.archived && a.type !== 'placement').sort((a, b) => Number(LIQUID.includes(b.type)) - Number(LIQUID.includes(a.type)))
  const [text, setText] = useState(''), [date, setDate] = useState(today), [accountId, setAccount] = useState(accounts[0]?.id ?? ''), [categoryId, setCategory] = useState('')
  const amount = text.trim() ? parseAmount(text, c) : null
  const a = useMemo(() => (amount ? canAfford(doc, { amount, date, accountId, ...(categoryId ? { categoryId } : {}) }, today) : null), [doc, amount, date, accountId, categoryId, today])
  const Icon = a ? ICON[a.verdict] : null, row = (l: string, before: number, after: number) => <tr><td>{l}</td><td><Secret>{f(before)}</Secret></td><td className={after < 0 ? 'error' : ''}><Secret>{f(after)}</Secret></td></tr>
  const problem = text.trim() && amount === null ? 'Montant illisible.' : date < today ? 'Choisissez aujourd’hui ou une date à venir.' : ''
  return <Sheet title="Pouvons-nous nous permettre cette dépense ?" dirty={false} extra={undefined}>
    {!accounts.length ? <p>Aucun compte en {LABEL[c]}.</p> : <>
      <div className="two"><Amount label="Montant" name="amount" currency={c} value={text} set={setText} /><Text label="Date" name="date" type="date" value={date} set={setDate} /></div>
      <Pick label="Payée avec" name="accountId" value={accountId} set={setAccount} options={accounts.map((x): [string, string] => [x.id, x.name + (isUnused(x) ? ' (non utilisé)' : x.type === 'epargne' ? ' (épargne)' : '')])} />
      <Pick label="Poste (facultatif)" name="categoryId" value={categoryId} set={setCategory} empty="Dépense non prévue" options={categoryOptions(doc, 'depense')} /></>}
    {problem && <p role="alert" className="error">{problem}</p>}
    {a && Icon && <section className="verdict" aria-live="polite"><div className={'verdicttop ' + a.verdict}><Icon aria-hidden /><b>{a.title}</b><EyeButton /></div>
      <ul className="why"><Secret>{a.reasons.map((r) => <li key={r}>{r}</li>)}</Secret></ul>
      <table className="beforeafter"><thead><tr><th><span className="sr">Élément</span></th><th>Avant</th><th>Après</th></tr></thead><tbody>
        {row(a.account.name, a.account.before, a.account.after)}
        {row('Reste à payer', a.commitments.before, a.commitments.after)}
        {row('Épargne totale', a.saving.balance, a.saving.after)}
        {a.daily && row(`Par jour, ${a.daily.days} jour${a.daily.days > 1 ? 's' : ''}`, a.daily.before, a.daily.after)}
        {row(`Fin ${a.end.month === today.slice(0, 7) ? 'de mois' : 'de ' + showMonth(a.end.month).split(' ')[0]!.toLowerCase()}, estimation`, a.end.before, a.end.after)}</tbody></table>
      <ul className="figlist"><li className={a.end.risk === 'élevé' ? 'over' : ''}><span>Risque de déficit en fin de mois</span><b>{a.end.risk}</b></li>{a.covered > 0 && <li><span>Déjà prévu au budget</span><b>{f(a.covered)}</b></li>}<li><span>{a.account.unused ? 'Disponible, non utilisé' : a.account.saving ? 'Disponible sur cette épargne' : 'Maximum sans toucher aux engagements ni à l’objectif d’épargne'}</span><b><Secret>{f(a.most)}</Secret></b></li></ul>
      <button type="button" className="soft wide" onClick={() => show(<EntryForm key="simulee" kind="depense" preset={{ categoryId, accountId, amount: amount!, ...(date > today ? { mode: 'impayee' as const, due: date } : {}), unplanned: !categoryId }} />)}>{date > today ? 'Préparer cette dépense à payer' : 'Passer à l’enregistrement'}</button>
      <small>Simulation : rien n’est enregistré.{date > lastDay(today.slice(0, 7)) ? ' Les mois à venir reposent sur les revenus et budgets prévus.' : ''}</small></section>}
  </Sheet>
}
