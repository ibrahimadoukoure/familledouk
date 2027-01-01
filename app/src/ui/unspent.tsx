/** Le coin « Non utilisé » : ce qui était prévu et n'a pas été dépensé, le total du mois et celui des mois précédents. */
import { useMemo } from 'react'
import { Archive } from 'lucide-react'
import { monthOf, showMonth } from '../domain/dates'
import { isUnused } from '../domain/defaults'
import { balance, live } from '../domain/engine'
import { format, sum } from '../domain/money'
import { unspent, unspentMonths } from '../domain/unspent'
import { CategoryIcon } from './icons'
import { Closure } from './pots'
import { Secret } from './secret'
import { useApp } from './state'

export function Unspent() {
  const { doc, month, today, setMonth, go } = useApp()
  const u = useMemo(() => unspent(doc, month, today), [doc, month, today]), all = useMemo(() => unspentMonths(doc, today), [doc, today])
  if (month > monthOf(today)) return null
  const a = live(doc.accounts).find(isUnused), held = a ? balance(doc, a, today) : 0
  const f = (n: number) => format(n, u.currency), pots = sum(all.map((x) => x.pot ?? 0))
  return <section className="dkpanel dkunspent" id="non-utilise"><div className="sub"><h2>Non utilisé</h2><strong>{f(u.total)}</strong></div>
    {u.items.map((i) => <div className="dkunspentline" key={i.categoryId}><CategoryIcon doc={doc} id={i.categoryId} /><span>{i.name}<small>{i.how === 'non utilisée' ? 'Non utilisée' : `${f(i.paid)} sur ${f(i.planned)}`}</small></span><b>{f(i.left)}</b></div>)}
    {!u.items.length && <p className="empty">Rien pour {showMonth(month).toLowerCase()}.</p>}
    {u.check.length > 0 && <details><summary>À vérifier, hors total : {f(sum(u.check.map((c) => c.left)))}</summary>{u.check.map((c) => <div className="dkunspentline" key={c.categoryId}><CategoryIcon doc={doc} id={c.categoryId} /><span>{c.name}<small>Ni payée ni cochée « Non utilisée »</small></span><b>{f(c.left)}</b></div>)}</details>}
    <Closure key={'c' + month} />
    {held !== 0 && <button className="dkunspentline tap" onClick={() => go('epargne')}><i className="cat" aria-hidden><Archive /></i><span>Mis à part en tout<small>Hors épargne</small></span><b><Secret>{format(held, 'XOF')}</Secret></b></button>}
    {all.length > 1 && <details><summary>Tous les mois : {f(sum(all.map((x) => x.total)))}</summary>
      <table><thead><tr><th>Mois</th><th>Non utilisé</th><th>Cagnotte</th></tr></thead><tbody>{all.map((x) => <tr key={x.month}><td><button className="soft quiet" onClick={() => setMonth(x.month)}>{showMonth(x.month)}</button></td><td>{f(x.total)}</td><td>{x.pot === null ? '–' : f(x.pot)}</td></tr>)}</tbody>
        <tfoot><tr><td>Total</td><td>{f(sum(all.map((x) => x.total)))}</td><td>{f(pots)}</td></tr></tfoot></table></details>}
  </section>
}
