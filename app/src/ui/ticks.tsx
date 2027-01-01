/** Récapitulatif des cases cochées. Il suit chaque geste, sans rechargement. */
import { useMemo, useState } from 'react'
import { format, LABEL } from '../domain/money'
import { showDate, showMonth } from '../domain/dates'
import { findBudget } from '../domain/budget'
import { budgetChanges, budgetLines, explainChange, noteLine, type ChangeView, type Light } from '../domain/pilot'
import { paidOn, quickView, tickRecap, type QuickLine, type QuickView } from '../domain/quick'
import { journal } from '../domain/journal'
import { lastMonths } from '../domain/series'
import { CircleAlert, CircleCheck, CircleDashed, TriangleAlert } from 'lucide-react'
import { Sheet } from './kit'
import { Grid } from './explorer'
import { useApp } from './state'

export function TickRecap({ v }: { v: QuickView }) {
  const t = useMemo(() => tickRecap(v), [v]), f = (n: number) => format(n, v.currency)
  if (!t.count) return null
  const more: [string, number][] = [['Versé sur des postes en partie payés', t.paidPartial], ['Économies sur les postes terminés', t.saved], ['Dépassements', t.over], ['Budget non consommé', t.unspent]]
  return <><div className="dkticks" role="status" aria-label="Récapitulatif des cases cochées">
    <div className="dkticktop"><b>{t.done} cochée{t.done > 1 ? 's' : ''} sur {t.count}</b><span>{t.percent} %</span></div>
    <i className="dkgauge" aria-hidden><i style={{ width: t.percent + '%' }} /></i>
    <dl><div><dt>Prévu coché</dt><dd data-recap="ticked">{f(t.ticked)}</dd></div><div><dt>Payé</dt><dd data-recap="paid">{f(t.paid)}</dd></div><div><dt>Reste à payer</dt><dd data-recap="left">{f(t.left)}</dd></div></dl></div>
    <details className="dkmore"><summary><span>Total prévu <b data-recap="planned">{f(t.planned)}</b></span><span><b data-recap="open">{t.open}</b> non cochée{t.open > 1 ? 's' : ''}{t.partial > 0 && `, dont ${t.partial} en partie payée${t.partial > 1 ? 's' : ''}`}</span>{t.over > 0 && <span className="error">Dépassements {f(t.over)}</span>}</summary>
      <ul aria-label="Détail du récapitulatif">{t.off > 0 && <li><span>Non utilisées</span><b>{t.off}</b></li>}{more.map(([l, n]) => <li key={l} className={n && (l === 'Dépassements' || n < 0) ? 'over' : ''}><span>{l}</span><b data-recap={l}>{f(n)}</b></li>)}</ul></details></>
}

const ICONS = { vert: CircleCheck, orange: TriangleAlert, rouge: CircleAlert, neutre: CircleDashed }
export const Status = ({ light, text }: { light: Light; text: string }) => { const Icon = ICONS[light]; return <span className={'light ' + light}><Icon aria-hidden />{text}</span> }

/** Motif demandé juste après un changement du prévu, sans bloquer : il reste modifiable dans le détail du poste. */
export function ReasonAsk({ ids, budgetId, done }: { ids: string[]; budgetId: string; done: () => void }) {
  const { mutate, toast } = useApp(), [text, setText] = useState('')
  const send = async (reason: string) => { if (!reason.trim()) return; const e = await mutate((d, c) => explainChange(d, budgetId, ids, reason, c), 'Motif enregistré.'); if (e) toast(Object.values(e)[0]!); else done() }
  return <div className="dkwhy"><label>Motif du changement<input maxLength={120} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void send(text) } }} /></label>
    <span className="dkpills">{['Prix en hausse', 'Besoin en plus', 'Erreur corrigée'].map((x) => <button type="button" key={x} onClick={() => void send(x)}>{x}</button>)}<button type="button" disabled={!text.trim()} onClick={() => void send(text)}>Valider</button><button type="button" onClick={done}>Plus tard</button></span></div>
}
export function Changes({ list, budgetId, names = true }: { list: ChangeView[]; budgetId: string; names?: boolean }) {
  const { doc } = useApp(), [open, setOpen] = useState(''), c = doc.budgets.find((b) => b.id === budgetId)?.currency ?? 'XOF', f = (n: number) => format(n, c)
  return <ul className="changes">{list.map((x) => <li key={x.id}><span><b>{names ? (x.categoryId === 'revenus' ? 'Revenus prévus' : doc.categories.find((k) => k.id === x.categoryId)?.name) + ' : ' : ''}{x.categoryId === 'revenus' ? 'montant modifié' : `${f(x.from)} → ${f(x.to)}`}</b><small>{new Date(x.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}{x.by && ` · ${x.by}`} · {x.reason || 'sans motif'}</small></span>
    {!x.reason && open !== x.id && doc.budgets.some((b) => b.changes?.some((k) => k.id === x.id)) && <button type="button" className="soft quiet" onClick={() => setOpen(x.id)}>Motif</button>}{open === x.id && <ReasonAsk ids={[x.id]} budgetId={budgetId} done={() => setOpen('')} />}</li>)}</ul>
}

/** Détail d'un poste : prévu, réel, écart, paiements, changements, observation et douze derniers mois. */
export function LineSheet({ line }: { line: QuickLine }) {
  const { doc, month, today, go, mutate } = useApp(), v = quickView(doc, month, today), b = findBudget(doc, month, v.currency), l = budgetLines(doc, v).find((x) => x.categoryId === line.categoryId), f = (n: number) => format(n, v.currency)
  const saved = b?.lineNotes?.[line.categoryId] ?? '', [note, setNote] = useState<string | null>(null), [error, setError] = useState('')
  const pays = journal(doc, { categoryId: line.categoryId, month, type: 'Dépense' }).filter((r) => r.currency === v.currency)
  const past = lastMonths(month, 12).reverse().map((m) => { const own = findBudget(doc, m, v.currency)?.lines.find((x) => x.categoryId === line.categoryId); return { m, planned: own?.revised, paid: paidOn(doc, line, m) } }).filter((x) => x.planned !== undefined || x.paid)
  const changes = b ? budgetChanges(b).filter((c) => c.categoryId === line.categoryId) : []
  return <Sheet title={line.name} dirty={note !== null}>
    {l && <><Status light={l.light} text={l.text} /><ul className="figlist"><li><span>Prévu au départ</span><b>{f(l.initial)}</b></li><li><span>Prévu révisé</span><b>{f(l.revised)}</b></li><li><span>Réel</span><b>{f(l.actual)}</b></li><li className={l.gap > 0 ? 'over' : ''}><span>Écart</span><b>{l.gap > 0 ? '+ ' : ''}{f(l.gap)}{l.gapRate !== null && ` (${l.gapRate > 0 ? '+' : ''}${l.gapRate} %)`}</b></li><li><span>Consommé</span><b>{l.rate === null ? 'Non calculable' : l.rate + ' %'}</b></li><li><span>Reste à payer</span><b>{f(l.left)}</b></li></ul>
      {l.hidden > 0 && <p className="note">Le budget révisé couvre la dépense, mais elle dépasse de {f(l.hidden)} le montant prévu au départ.</p>}</>}
    <h3>Paiements</h3>{pays.map((r) => <div className="move" key={r.id}><span>{r.title}<small>{[...new Set(r.paidOn)].map(showDate).join(', ') || 'À payer'} · {r.status}{r.accounts && ` · ${r.accounts}`}</small></span><b>{f(r.paid - (r.refunded ?? 0))}{r.paid < r.amount && ` / ${f(r.amount)}`}</b></div>)}{!pays.length && <p className="empty">Aucun paiement.</p>}
    {changes.length > 0 && <><h3>Changements du prévu</h3><Changes list={changes} budgetId={b!.id} names={false} /></>}
    <label className="field">Observation pour {showMonth(month).toLowerCase()}<textarea rows={2} maxLength={500} value={note ?? saved} onChange={(e) => setNote(e.target.value)} /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <span className="actions">{note !== null && note.trim() !== saved && <button type="button" className="cta small" onClick={async () => { const e = await mutate((d, c) => noteLine(d, month, line.categoryId, note, c), 'Observation enregistrée.'); if (e) setError(Object.values(e)[0]!); else setNote(null) }}>Enregistrer l’observation</button>}<button type="button" className="soft" onClick={() => go('journal', { categoryId: line.categoryId, month })}>Voir les opérations</button></span>
    {past.length > 0 && <details><summary>Douze derniers mois, en {LABEL[v.currency]}</summary><Grid head={['Mois', 'Prévu', 'Réel']} rows={past.map((x) => [showMonth(x.m), x.planned === undefined ? 'Aucun' : f(x.planned), f(x.paid)])} /></details>}
  </Sheet>
}
