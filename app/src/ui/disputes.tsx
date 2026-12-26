/** Saisies enregistrées différemment sur deux appareils : les deux versions côte à côte, et un choix explicite. */
import { useMemo, useState } from 'react'
import { Scale } from 'lucide-react'
import { disputes, settle, type Choice, type OpenDispute } from '../domain/disputes'
import { ask } from './ask'
import { useApp } from './state'

const KIND = { entries: 'Opération', transfers: 'Virement', adjustments: 'Ajustement', accounts: 'Compte' }
export function Disputes() {
  const { doc, mutate, toast } = useApp(), list = useMemo(() => disputes(doc), [doc]), [busy, setBusy] = useState(false)
  if (!list.length) return null
  const choose = async (x: OpenDispute, c: Choice, label: string) => {
    if (busy || !await ask(`« ${x.name} » : ${label.toLowerCase()} ? L’autre version restera dans l’historique de la fiche.`, 'Confirmer')) return
    setBusy(true)
    const e = await mutate((d, k) => settle(d, x.collection, x.id, c, k), `« ${x.name} » : votre choix est enregistré.`)
    setBusy(false); if (e) toast(Object.values(e)[0]!)
  }
  return <section className="card dispute" aria-label="Saisies à départager"><h2><Scale aria-hidden />{list.length > 1 ? `${list.length} saisies à départager` : 'Une saisie à départager'}</h2>
    <p>Deux appareils ont enregistré des versions différentes. Rien n’est perdu : comparez-les, puis choisissez. D’ici là, les soldes suivent la première version et la simulation est suspendue.</p>
    {list.map((x) => <article key={x.collection + x.id}><h3>{x.name} <small>{KIND[x.collection]}</small></h3>
      <div className="versions">{([['Première version', x.mine, 'mine', 'Garder la première version'], ['Seconde version', x.other, 'other', x.other[0] === 'Fiche supprimée' ? 'Supprimer la fiche' : 'Garder la seconde version']] as const).map(([t, l, c, act]) => <div key={c}><b>{t}</b><ul>{l.map((s, i) => <li key={i}>{s}</li>)}</ul>
        <button className="soft" disabled={busy} onClick={() => void choose(x, c, act)}>{act}<span className="sr"> : {x.name}</span></button></div>)}</div>
      {x.both && <button className="cta small" disabled={busy} onClick={() => void choose(x, 'both', x.both!)}>{x.both}</button>}</article>)}
  </section>
}
