/** Accueil : le budget encore disponible d'abord, puis ce qui demande une action. Aucun revenu n'y est écrit en clair. */
import { useMemo } from 'react'
import { ArrowLeftRight, CalendarClock, Camera, ChevronRight, CircleAlert, HandCoins, ListChecks, PiggyBank, Plus, Wallet } from 'lucide-react'
import { format, sum } from '../domain/money'
import { daysBetween, lastDay, monthOf, showDate } from '../domain/dates'
import { dues } from '../domain/commitments'
import { debtDues } from '../domain/debts'
import { consolidate, balance, live } from '../domain/engine'
import { journal } from '../domain/journal'
import { amountAt } from '../domain/recurring'
import { openLeft, quickView } from '../domain/quick'
import { pocketsOf } from '../domain/savings'
import { LIQUID } from '../domain/defaults'
import { canRead } from '../services/ocr'
import { Disputes } from './disputes'
import { EntryForm, GoalForm, PayForm, TransferForm } from './forms'
import { Steps } from './home'
import { CategoryIcon } from './icons'
import { alerts, Empty, Section } from './parts'
import { GoalLine } from './projects'
import { FeedSheet } from './savings'
import { EyeButton, Secret } from './secret'
import { Total, useApp } from './state'

export function Dashboard() {
  const { doc, month, today, show, go, session } = useApp()
  const v = useMemo(() => quickView(doc, month, today), [doc, month, today]), f = (n: number) => format(n, v.currency), now = monthOf(today), current = month === now
  const due = useMemo(() => dues(doc, month, today, v.currency), [doc, month, today, v.currency])
  const recent = useMemo(() => journal(doc, { from: month + '-01', to: lastDay(month) }).filter((r) => r.paidOn.length > 0).slice(0, 5), [doc, month])
  const owed = useMemo(() => (month < now ? [] : debtDues(doc, lastDay(month)).filter((x) => current || x.date >= month + '-01')), [doc, month, now, current])
  if (!live(doc.accounts).length) return <Steps />
  const left = v.planned - v.spent, share = v.planned > 0 ? Math.min(100, Math.max(0, Math.round((v.spent * 100) / v.planned))) : 0, days = current ? daysBetween(today, lastDay(month)) + 1 : 0
  // Obligations : charges fixes, et factures ou échéances déjà connues. Les enveloppes libres n'y sont pas.
  const open = sum(v.lines.map((l) => (l.fixed ? openLeft(l) : Math.min(l.due ?? 0, openLeft(l))))) + v.reserved
  // Une charge fixe du budget encore jamais payée est une obligation, même sans facture enregistrée.
  const known = new Set(due.map((d) => d.categoryId)), fixed = v.lines.filter((l) => l.fixed && openLeft(l) > 0 && !known.has(l.categoryId) && !l.due)
  const lines = [...v.lines].filter((l) => l.planned > 0).sort((a, b) => Number(a.left === 0) - Number(b.left === 0) || b.paid / b.planned - a.paid / a.planned || b.planned - a.planned).slice(0, 5)
  const goals = live(doc.goals).filter((g) => !g.archived).slice(0, 3)
  const held = (l: ReturnType<typeof pocketsOf>) => consolidate(doc, l.map((a) => ({ amount: balance(doc, a, today), currency: a.currency, date: today })), today)
  const warnings = current ? alerts(doc, today, session.demo).filter((a) => a.strong && a.view !== 'charges') : []
  const openDue = (key: string) => {
    const e = doc.entries.find((x) => x.id === key)
    if (e) return show(<PayForm key={e.id} entry={e} />)
    const [id, date] = key.split('|') as [string, string], recurring = doc.recurring.find((r) => r.id === id)!
    show(<EntryForm key={key} kind="depense" planned={{ recurring, date, amount: amountAt(recurring, date) }} />)
  }
  return <div className="dash"><Disputes /><Steps />
    <section className="herocard" aria-label="Budget disponible"><div className="herotop"><span>Budget disponible</span>{days > 0 && <span className="pill">{days} jour{days > 1 ? 's' : ''}</span>}</div>
      <strong className="big">{v.budget ? f(left) : 'À définir'}</strong>
      {v.budget ? <><div className="meter" role="img" aria-label={`${share} % du budget dépensé`}><i style={{ width: share + '%' }} className={left < 0 ? 'over' : ''} /></div>
        <div className="herofoot"><span>{share} % utilisé</span><span>Prévu {f(v.planned)}</span></div></> : <button className="cta gold" onClick={() => go('budget')}>Préparer le budget</button>}</section>
    <div className="acts"><button onClick={() => show(<EntryForm key="d" kind="depense" />)}><i><Plus /></i>Dépense</button>
      {canRead() && <button onClick={() => { go('simple'); setTimeout(() => { document.getElementById('lire-recu')?.click(); document.getElementById('saisie')?.scrollIntoView() }, 60) }}><i><Camera /></i>Reçu</button>}
      <button onClick={() => go('simple')}><i><ListChecks /></i>Cocher</button><button onClick={() => show(<TransferForm key="t" />)}><i><ArrowLeftRight /></i>Virement</button></div>
    <div className="stats"><button onClick={() => go('journal')}><small>Dépensé</small><b>{f(v.spent)}</b></button><button onClick={() => go('simple')}><small>Reste à régler</small><b>{f(open)}</b></button></div>
    <section className="card saver"><button className="saverinfo" onClick={() => go('epargne')}><i className="cat gold" aria-hidden><PiggyBank /></i><span><b>Mon épargne</b><small><Secret><Total v={held(pocketsOf(doc))} /></Secret></small></span></button><EyeButton /><button className="soft" aria-label="Alimenter mon épargne" onClick={() => show(<FeedSheet />)}>Alimenter</button>
      <button className="saverinfo" onClick={() => go('comptes')}><i className="cat" aria-hidden><Wallet /></i><span><b>Comptes courants</b><small><Secret><Total v={held(live(doc.accounts).filter((a) => LIQUID.includes(a.type) && !a.archived))} /></Secret></small></span><ChevronRight /></button></section>
    {warnings.length > 0 && <ul className="alerts" aria-label="Alertes">{warnings.map((a) => <li key={a.text} className="strong"><button onClick={() => go(a.view)}><CircleAlert /><span>{a.text}</span><ChevronRight /></button></li>)}</ul>}
    <div className="cols">
      <Section title="À venir" action={<button className="soft quiet" onClick={() => go('charges')}>Tout voir</button>}>
        {due.slice(0, 4).map((d) => <button className="line" key={d.key} onClick={() => openDue(d.key)}><CategoryIcon doc={doc} id={d.categoryId} /><span><b>{d.title}</b><small className={d.date < today ? 'error' : ''}>{d.date < today ? 'En retard, ' : ''}{showDate(d.date)}</small></span><strong>{f(d.amount)}</strong></button>)}
        {fixed.slice(0, Math.max(0, 5 - Math.min(4, due.length))).map((l) => <button className="line" key={l.id} onClick={() => go('simple')}><CategoryIcon doc={doc} id={l.categoryId} /><span><b>{l.name}</b><small>À régler ce mois-ci</small></span><strong>{f(openLeft(l))}</strong></button>)}
        {owed.slice(0, 3).map((x) => <button className="line" key={x.debt.id + x.date} onClick={() => go('dettes')}><i className="cat" aria-hidden><HandCoins /></i><span><b>{x.debt.name}</b><small className={x.date < today ? 'error' : ''}>{x.date < today ? 'En retard, ' : ''}{showDate(x.date)}</small></span><strong><Secret>{format(x.amount, x.debt.currency)}</Secret></strong></button>)}
        {!due.length && !fixed.length && !owed.length && <div className="calm"><CalendarClock /><span>Rien à régler.</span></div>}</Section>
      <Section title="Budget par poste" action={<button className="soft quiet" onClick={() => go('budget')}>Ouvrir</button>}>
        {lines.map((l) => <button className="envelope" key={l.id} onClick={() => go('journal', { categoryId: l.categoryId, paidIn: month })}><CategoryIcon doc={doc} id={l.categoryId} /><span className="envname">{l.name}</span><b className={l.left < 0 ? 'error' : ''}>{l.left < 0 ? `+ ${f(-l.left)}` : f(l.left)}</b><i className="meter" aria-hidden><i className={l.left < 0 ? 'over' : ''} style={{ width: Math.min(100, (l.paid * 100) / l.planned) + '%' }} /></i><small>{f(l.paid)} sur {f(l.planned)}</small></button>)}
        {!lines.length && <Empty>Aucun budget pour ce mois.</Empty>}</Section>
      <Section title="Objectifs" action={<button className="soft quiet" onClick={() => (goals.length ? go('projets') : show(<GoalForm key="g" kind="projet" />))}>{goals.length ? 'Gérer' : 'Ajouter'}</button>}>{goals.length ? goals.map((g) => <GoalLine key={g.id} g={g} />) : <Empty>Aucun objectif.</Empty>}</Section>
      <Section title="Opérations récentes" action={<button className="soft quiet" onClick={() => go('journal')}>Tout voir</button>}>
        {recent.map((r) => { const out = r.type === 'Dépense'; return <button className="line" key={r.id} onClick={() => go('journal')}>{r.collection === 'entries' ? <CategoryIcon doc={doc} id={r.categoryId} /> : <i className="cat" aria-hidden><ArrowLeftRight /></i>}<span><b>{r.title}</b><small>{showDate(r.date)}</small></span><strong className={r.sign > 0 ? 'green' : ''}>{out ? `− ${format(r.amount, r.currency)}` : <Secret>{format(r.amount, r.currency)}</Secret>}</strong></button> })}
        {!recent.length && <Empty>Aucune opération ce mois-ci.</Empty>}</Section></div></div>
}
