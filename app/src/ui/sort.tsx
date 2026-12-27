/** Articles d'un reçu ou d'une liste photographiée : chacun montre sa catégorie, modifiable, et les totaux par poste suivent. */
import { useState, type FormEvent } from 'react'
import { format, sum } from '../domain/money'
import { monthOf } from '../domain/dates'
import { live } from '../domain/engine'
import { LIQUID } from '../domain/defaults'
import { envelopeOf, undoBatch } from '../domain/quick'
import { partsOf, savePart, type Kept, type Scan } from '../domain/scan'
import { CategoryIcon } from './icons'
import { categoryOptions } from './kit'
import { useApp } from './state'

export function Sort({ scan, was = [], done, single, cancel }: { scan: Scan; was?: string[]; done: (parts: Kept[]) => void; single?: () => void; cancel: () => void }) {
  const { doc, today, mutate } = useApp(), c = doc.settings.displayCurrency, f = (n: number) => format(n, c)
  const [articles, setArticles] = useState(scan.articles), [date, setDate] = useState(scan.date), [chosen, setChosen] = useState(scan.accountId), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const accounts = live(doc.accounts).filter((a) => !a.archived && a.currency === c && LIQUID.includes(a.type) && a.openingDate <= date), from = accounts.find((a) => a.id === chosen) ?? accounts[0]
  const parts = partsOf(articles, scan.receipt.shop), name = (id: string) => doc.categories.find((x) => x.id === id)?.name ?? 'À classer', all = sum(articles.map((a) => a.amount))
  const place = (i: number, categoryId: string) => { setArticles((l) => l.map((a, k) => (k === i ? { ...a, categoryId } : a))); setError('') }
  const left = (id: string, amount: number) => {
    if (!id || !date) return ''
    const l = envelopeOf(doc, id, monthOf(date), today), again = sum(live(doc.entries).flatMap((e) => (e.categoryId === id ? e.payments.filter((p) => was.includes(String(p.quick))).map((p) => p.amount) : [])))
    return l.planned <= 0 ? 'Sans montant prévu ce mois' : amount > l.left + again ? `Dépasse ce qui reste (${f(Math.max(0, l.left + again))})` : `Reste après : ${f(l.left + again - amount)}`
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (articles.some((a) => !a.categoryId)) return setError('Choisissez un poste pour chaque article.')
    if (!date || date > today) return setError('La date du paiement ne peut pas être à venir.')
    if (!from) return setError('Aucun compte n’était ouvert à cette date.')
    const kept = parts.map((p): Kept => ({ ...p, batch: crypto.randomUUID(), date, accountId: from.id }))
    setBusy(true)
    const why = await mutate((d, k) => kept.reduce((x, p) => savePart(x, p, k), was.reduce((x, b) => undoBatch(x, b, k), d)), `Reçu rangé : ${kept.map((p) => `${name(p.categoryId)} ${f(p.amount)}`).join(', ')}.`)
    setBusy(false)
    if (why) setError(Object.values(why)[0]!); else done(kept)
  }
  return <form className="dktip dksort" onSubmit={submit} noValidate><b>{articles.length} articles, {parts.length} catégorie{parts.length > 1 ? 's' : ''}</b>
    {scan.doubts.length > 0 && !was.length && <p className="note">À vérifier : {scan.doubts.join(' ; ')}.</p>}
    <div className="dksums">{parts.map((p) => <div key={p.categoryId || 'x'}><CategoryIcon doc={doc} id={p.categoryId} /><span>{name(p.categoryId)}<small>{left(p.categoryId, p.amount)}</small></span><b>{f(p.amount)}</b></div>)}</div>
    <p>Changez la catégorie d’un article s’il est mal placé.</p>
    {articles.map((a, i) => <label className="dkarticle" key={i}><span>{a.label}<b>{f(a.amount)}</b></span><select aria-label={`Catégorie de ${a.label}`} aria-invalid={!!error && !a.categoryId} value={a.categoryId} onChange={(e) => place(i, e.target.value)}><option value="">Choisir…</option>{categoryOptions(doc, 'depense')}</select></label>)}
    <div className="two"><label>Date<input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></label><label>Compte<select value={from?.id ?? ''} onChange={(e) => setChosen(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label></div>
    <small>Comparez les montants avec la photo.</small>
    {error && <p role="alert" className="error">{error}</p>}
    <span className="actions"><button className="cta small" disabled={busy}>Enregistrer {f(all)}</button>{single && <button type="button" className="soft" disabled={busy} onClick={single}>Saisir autrement</button>}<button type="button" className="soft quiet" disabled={busy} onClick={cancel}>Annuler</button></span></form>
}
