/** Salaires et revenus du foyer. */
import { Plus } from 'lucide-react'
import { format } from '../domain/money'
import { lastDay, monthOf, showDate, showMonth } from '../domain/dates'
import { FREQUENCIES } from '../domain/defaults'
import { dueOf, live, monthView, SALARY, salaryView, statusOf, type MonthView } from '../domain/engine'
import { nextDue } from '../domain/recurring'
import type { Member } from '../domain/types'
import { EntryForm, PayForm, RecurringForm } from './forms'
import { BillLine, Empty, PlannedLine, RateNote, Section, Tile } from './parts'
import { SalaryForm } from './setup'
import { EyeButton, Secret } from './secret'
import { Total, useApp } from './state'

export function SalaryCard({ m, v }: { m: Member; v: MonthView }) {
  const { doc, month, today, show } = useApp()
  const s = salaryView(doc, v, month, m.id, today), planned = s.planned[0], bill = s.bills[0], waiting = s.expected.total > 0 || s.expected.missing.length > 0, got = s.received.total > 0 || s.received.missing.length > 0
  /** Déjà reçu : le bouton ouvre ce salaire pour le corriger, au lieu d'en saisir un second. */
  const paid = waiting ? undefined : live(doc.entries).find((e) => e.kind === 'revenu' && e.categoryId === SALARY && e.memberId === m.id && e.payments.some((p) => monthOf(p.date) === month))
  const act = () => show(bill ? <PayForm key={bill.id} entry={bill} /> : planned ? <EntryForm key={planned.date} kind="revenu" planned={planned} /> : paid ? <EntryForm key={paid.id} kind="revenu" entry={paid} /> : <EntryForm key={m.id} kind="revenu" preset={{ categoryId: SALARY, memberId: m.id }} />)
  return <article className="salary"><i className="avatar" aria-hidden>{m.name.slice(0, 2)}</i>
    <div><small>Salaire · {m.name}</small><b><Secret><Total v={got || !waiting ? s.received : s.expected} /></Secret></b>
      <small>{waiting ? <>{got ? <>Encore attendu <Secret><Total v={s.expected} /></Secret></> : `Attendu le ${showDate(bill ? dueOf(bill) : planned!.date)}`}</> : got ? 'Reçu' : 'Rien ce mois-ci'}</small></div>
    <button className="soft" onClick={act} aria-label={`${waiting ? 'Encaisser' : paid ? 'Corriger' : 'Saisir'} le salaire de ${m.name}`}>{waiting ? 'Déjà reçu' : paid ? 'Corriger' : 'Saisir'}</button></article>
}

export function Incomes() {
  const { doc, month, today, show } = useApp()
  const v = monthView(doc, month, today), people = live(doc.members).filter((m) => !m.common)
  const open = v.bills.filter((b) => b.kind === 'revenu'), planned = v.planned.filter((p) => p.recurring.kind === 'revenu')
  const done = live(doc.entries).filter((e) => e.kind === 'revenu' && statusOf(e) === 'payée' && (e.payments.some((p) => monthOf(p.date) === month) || (dueOf(e) >= month + '-01' && dueOf(e) <= lastDay(month))))
  const rec = live(doc.recurring).filter((r) => r.kind === 'revenu')
  return <>
    <div className="toolbar"><EyeButton /><button className="cta small" onClick={() => show(<SalaryForm />)}>Régler les salaires</button></div>
    <div className="salaries">{people.map((m) => <SalaryCard key={m.id} m={m} v={v} />)}</div>
    <div className="tiles two-up"><Tile name="Revenus encaissés" v={v.received} /><Tile name="Revenus attendus" v={v.expected} tone="soon" /></div>
    <RateNote v={[v.received, v.expected]} />
    <Section title={`Revenus de ${showMonth(month).toLowerCase()}`} action={<button className="cta small" onClick={() => show(<EntryForm kind="revenu" />)}><Plus />Revenu</button>}>
      {(open.length > 0 || planned.length > 0) && <h3>À encaisser ({open.length + planned.length})</h3>}{open.map((e) => <BillLine key={e.id} e={e} />)}{planned.map((p) => <PlannedLine key={p.recurring.id + p.date} p={p} />)}
      {done.length > 0 && <h3>Encaissés ({done.length})</h3>}{done.map((e) => <BillLine key={e.id} e={e} />)}
      {!open.length && !planned.length && !done.length && <Empty>Aucun revenu sur ce mois.</Empty>}</Section>
    <Section title="Revenus réguliers" action={<button className="soft" onClick={() => show(<RecurringForm kind="revenu" />)}>+ Autre</button>}>
      {rec.map((r) => { const n = nextDue(doc, r, today); return <button key={r.id} className="line" onClick={() => show(<RecurringForm key={r.id} item={r} />)}><span><b>{r.title}</b><small>{doc.members.find((m) => m.id === r.memberId)?.name} · {r.frequency === 'perso' ? `tous les ${r.every} ${r.unit}` : FREQUENCIES[r.frequency].toLowerCase()}{r.auto && !r.archived && ' · reçu automatiquement'}{r.archived ? ' · archivé' : n ? ` · prochain le ${showDate(n)}` : ' · terminé'}</small></span><strong className="green"><Secret>{format(r.amount, r.currency)}</Secret></strong></button> })}
      {!rec.length && <Empty>Aucun revenu régulier.</Empty>}</Section>
  </>
}
