/** Éléments partagés par les écrans. */
import { useMemo, useState, type ReactNode } from 'react'
import { Info } from 'lucide-react'
import { CURRENCIES, format, LABEL, sum } from '../domain/money'
import { addDays, lastDay, monthOf, showDate } from '../domain/dates'
import { breakdown, DEFINITIONS, dueOf, isStale, live, monthView, rateAt, refundedAmount, remaining, statusOf, type Consolidated, type MonthView } from '../domain/engine'
import { budgetView, findBudget } from '../domain/budget'
import { debtDues } from '../domain/debts'
import type { Planned } from '../domain/recurring'
import { save, type Clock } from '../domain/commands'
import type { Doc, Entry } from '../domain/types'
import { EntryForm, PayForm } from './forms'
import { lastBackup } from './files'
import { CategoryIcon } from './icons'
import { Secret } from './secret'
import { Total, useApp, type View } from './state'

/** Indicateurs qui diraient un salaire ou un solde : cachés tant que l'utilisateur ne demande pas à les voir. */
const PRIVATE = new Set(['Trésorerie', 'Revenus encaissés', 'Revenus attendus', 'Reste à vivre constaté', 'Reste à vivre prévu', 'Capacité d’épargne', 'Épargne du mois', 'Fin de mois estimée'])
export function Tile({ name, v, extra, tone = '' }: { name: string; v: Consolidated; extra?: ReactNode; tone?: string }) {
  const [open, setOpen] = useState(false)
  return <article className={'tile ' + tone}><div><span>{name}</span><button className="icon" aria-expanded={open} aria-label={'Définition : ' + name} onClick={() => setOpen(!open)}><Info size={16} /></button></div>
    <b>{PRIVATE.has(name) ? <Secret><Total v={v} /></Secret> : <Total v={v} />}</b>{extra && <small>{extra}</small>}{open && <p>{DEFINITIONS[name]}</p>}</article>
}
const both = (v: Consolidated) => [...(v.total || !v.missing.length ? [format(v.total, v.currency)] : []), ...v.missing.map((m) => format(m.amount, m.currency))].join(' et ')
/** Mois terminé : ce qui restait dû à sa clôture, et ce qui l'est encore aujourd'hui. */
export const atClose = (v: MonthView, month: string) => v.unpaidAtClose && `Factures impayées au ${showDate(lastDay(month))} : ${both(v.unpaidAtClose)}. À ce jour : ${both(v.unpaid)}.`
export const Section = ({ title, action, children, className = '' }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) =>
  <section className={'card ' + className}><div className="sub"><h2>{title}</h2>{action}</div>{children}</section>
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>

export function BillLine({ e }: { e: Entry }) {
  const { doc, today, show } = useApp()
  const st = statusOf(e), late = st !== 'payée' && dueOf(e) < today, income = e.kind === 'revenu'
  return <div className="bill">
    <button className="line" onClick={() => show(<EntryForm key={e.id} kind={e.kind} entry={e} />)}><CategoryIcon doc={doc} id={e.categoryId} />
      <span><b>{e.title}</b><small>{st === 'payée' ? `${income ? 'Encaissé' : 'Payée'} · ${doc.members.find((m) => m.id === e.memberId)?.name}` : `Échéance ${showDate(dueOf(e))}`}{st === 'partielle' && !income && ` · payé ${format(e.amount - remaining(e), e.currency)} sur ${format(e.amount, e.currency)}`}{!!e.refunds?.length && ` · remboursé ${format(refundedAmount(e), e.currency)}`}</small></span>
      <strong className={income ? 'green' : ''}>{income ? <Secret>{format(st === 'payée' ? e.amount : remaining(e), e.currency)}</Secret> : format(st === 'payée' ? e.amount : remaining(e), e.currency)}{late && <em className="tag late">En retard</em>}{e.obligatory && st !== 'payée' && !late && <em className="tag">Prioritaire</em>}{e.dispute && <em className="tag late">À départager</em>}</strong></button>
    {st !== 'payée' && <button className="soft" onClick={() => show(<PayForm key={e.id} entry={e} />)}>{income ? 'Encaisser' : 'Payer'}</button>}
  </div>
}
export function PlannedLine({ p }: { p: Planned }) {
  const { doc, today, show, mutate } = useApp()
  const r = p.recurring, income = r.kind === 'revenu', alone = !!r.auto && p.date >= today, open = () => show(<EntryForm key={r.id + p.date} kind={r.kind} planned={p} />)
  const change = (f: (dates: string[]) => string[]) => (d: Doc, c: Clock) => { const x = d.recurring.find((y) => y.id === r.id)!; return save(d, 'recurring', { ...x, skipped: f(x.skipped) }, c) }
  const skip = () => void mutate(change((l) => [...l, p.date]), `« ${r.title} » du ${showDate(p.date)} ne sera plus proposé.`, undefined, () => void mutate(change((l) => l.filter((x) => x !== p.date)), 'Échéance rétablie.'))
  return <div className="bill">
    <button className="line" onClick={open}><CategoryIcon doc={doc} id={r.categoryId} /><span><b>{r.title}</b><small>Prévu le {showDate(p.date)}{!alone && ', à confirmer'}</small></span>
      <strong className={r.kind === 'revenu' ? 'green' : ''}>{income ? <Secret>{format(p.amount, r.currency)}</Secret> : format(p.amount, r.currency)}{p.date < today && <em className="tag late">À traiter</em>}</strong></button>
    {!alone && <><button className="soft" onClick={open}>Confirmer</button><button className="soft quiet" onClick={skip}>Ignorer</button></>}
  </div>
}

export function alerts(doc: Doc, today: string, demo = false): { text: string; view: View; strong: boolean }[] {
  const out: ReturnType<typeof alerts> = []
  const v = monthView(doc, monthOf(today), today), limit = addDays(today, doc.settings.alertDays)
  const late = v.bills.filter((b) => b.kind === 'depense' && dueOf(b) < today).length + v.planned.filter((p) => p.recurring.kind === 'depense' && p.date < today).length
  const soon = live(doc.entries).filter((b) => b.kind === 'depense' && remaining(b) > 0 && dueOf(b) >= today && dueOf(b) <= limit).length + v.planned.filter((p) => p.recurring.kind === 'depense' && p.date >= today && p.date <= limit).length
  if (late) out.push({ text: `${late} charge${late > 1 ? 's' : ''} en retard ou à traiter`, view: 'charges', strong: true })
  if (soon) out.push({ text: `${soon} échéance${soon > 1 ? 's' : ''} dans les ${doc.settings.alertDays} jours`, view: 'charges', strong: false })
  const owed = debtDues(doc, limit), overdue = owed.filter((x) => x.date < today).length
  if (owed.length) out.push({ text: overdue ? `${overdue} échéance${overdue > 1 ? 's' : ''} de dette ou tontine en retard` : `${owed.length} échéance${owed.length > 1 ? 's' : ''} de dette ou tontine à venir`, view: 'dettes', strong: overdue > 0 })
  for (const c of CURRENCIES) {
    const b = findBudget(doc, monthOf(today), c)
    const over = b ? budgetView(doc, b).rows.filter((r) => r.left < 0).length : 0
    if (over) out.push({ text: `${over} enveloppe${over > 1 ? 's' : ''} dépassée${over > 1 ? 's' : ''} en ${LABEL[c]}`, view: 'budget', strong: true })
  }
  if (new Set(live(doc.accounts).map((a) => a.currency)).size > 1) {
    const r = rateAt(doc.rates, today)
    if (!r) out.push({ text: 'Aucun taux XOF/CAD : les totaux restent séparés par devise', view: 'devises', strong: true })
    else if (isStale(r, today, doc.settings.staleDays)) out.push({ text: `Taux du ${showDate(r.date)} à actualiser`, view: 'devises', strong: true })
  }
  if (!demo && live(doc.entries).length) {
    const last = lastBackup()
    if (!last || addDays(last, 14) < today) out.push({ text: last ? `Dernière sauvegarde le ${showDate(last)}` : 'Aucune sauvegarde exportée depuis cet appareil', view: 'reglages', strong: !last })
  }
  return out
}

export function RateNote({ v }: { v: Consolidated[] }) {
  const { doc, today } = useApp()
  if (!v.some((x) => x.converted)) return null
  const r = rateAt(doc.rates, today)!
  return <p className="ratenote">Totaux convertis à titre indicatif {doc.settings.valuation === 'historique' ? 'au taux connu à la date de chaque opération' : `au taux du ${showDate(r.date)} : 1 $ CA = ${r.xofPerCad.replace('.', ',')} FCFA (${r.source})`}.</p>
}

/** Répartition par catégorie principale, de la plus lourde à la plus légère. Chaque barre ouvre les opérations concernées. */
export function Ranking({ kind, period, before, max = 99 }: { kind: 'depense' | 'revenu'; period: string; before?: string; max?: number }) {
  const { doc, today, go } = useApp()
  const [rows, detail, prev] = useMemo(() => [breakdown(doc, period, kind, 'top', today), breakdown(doc, period, kind, 'categoryId', today), before ? breakdown(doc, before, kind, 'top', today) : []], [doc, period, kind, before, today])
  const wrap = (x: ReactNode) => (kind === 'revenu' ? <Secret>{x}</Secret> : x)
  const total = sum(rows.map((r) => r.value.total)), top = Math.max(1, ...rows.map((r) => r.value.total))
  const cat = (id: string) => doc.categories.find((c) => c.id === id)
  if (!rows.length) return <Empty>Rien sur cette période.</Empty>
  return <div className="ranking">{rows.slice(0, max).map((r) => {
    const subs = detail.filter((d) => cat(d.key)?.parentId === r.key), old = prev.find((x) => x.key === r.key)
    return <button key={r.key} className="rank" onClick={() => go('journal', { categoryId: r.key, paidIn: period })}>
      <CategoryIcon doc={doc} id={r.key} /><span className="name"><b>{cat(r.key)?.name}</b> <span className="val">{wrap(<><Total v={r.value} />{total > 0 && r.value.total > 0 && <em> · {Math.round((r.value.total * 100) / total)} %</em>}</>)}</span></span>
      <span className="track" aria-hidden><i className={kind === 'revenu' ? 'in' : ''} style={{ width: `${Math.max(0, (r.value.total * 100) / top)}%` }} /></span>
      {(subs.length > 0 || before) && <small>{subs.map((s, i) => <span key={s.key}>{i > 0 && ' · '}{cat(s.key)?.name} {wrap(<Total v={s.value} />)}</span>)}{subs.length > 0 && before && ' · '}{before && <>mois précédent {old ? wrap(<Total v={old.value} />) : 'rien'}</>}</small>}
    </button> })}
    {rows.length > max && <p>{rows.length - max} autre{rows.length - max > 1 ? 's' : ''} catégorie{rows.length - max > 1 ? 's' : ''} dans le bilan.</p>}</div>
}
export const billsOf = (doc: Doc, month: string) => live(doc.entries).filter((e) => (e.due || e.recurringId || e.kind === 'revenu') && dueOf(e) >= month + '-01' && dueOf(e) <= lastDay(month))
