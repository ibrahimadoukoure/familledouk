import { useState, type ReactNode } from 'react'
import { Info, Plus } from 'lucide-react'
import { format, LABEL, sum, CURRENCIES, type Currency } from '../domain/money'
import { addDays, addMonths, lastDay, monthOf, showDate, showMonth } from '../domain/dates'
import { ACCOUNT_TYPES, FREQUENCIES } from '../domain/defaults'
import { balance, breakdown, DEFINITIONS, dueOf, goalView, isStale, live, monthView, movements, rateAt, remaining, statusOf, yearRows, type Consolidated } from '../domain/engine'
import { budgetView, findBudget } from '../domain/budget'
import { journal, type Filters } from '../domain/journal'
import { journalCsv } from '../domain/csv'
import { nextDue, type Planned } from '../domain/recurring'
import { save } from '../domain/commands'
import type { Account, Doc, Entry, Goal } from '../domain/types'
import { AccountForm, BudgetForm, DeleteButton, EntryForm, GoalForm, PayForm, ReconcileForm, RecurringForm, TransferForm } from './forms'
import { accountOptions, categoryOptions, memberOptions, Pick, Sheet } from './kit'
import { download, lastBackup } from './files'
import { Total, useApp } from './state'

function Tile({ name, v, extra, tone = '' }: { name: string; v: Consolidated; extra?: ReactNode; tone?: string }) {
  const [open, setOpen] = useState(false)
  return <article className={'tile ' + tone}><div><span>{name}</span><button className="icon" aria-expanded={open} aria-label={'Définition : ' + name} onClick={() => setOpen(!open)}><Info size={16} /></button></div>
    <b><Total v={v} /></b>{extra && <small>{extra}</small>}{open && <p>{DEFINITIONS[name]}</p>}</article>
}
export const Section = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) =>
  <section className="card"><div className="sub"><h2>{title}</h2>{action}</div>{children}</section>
const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>

function BillLine({ e }: { e: Entry }) {
  const { doc, today, show } = useApp()
  const st = statusOf(e), late = st !== 'payée' && dueOf(e) < today
  return <div className="bill">
    <button className="line" onClick={() => show(<EntryForm key={e.id} kind={e.kind} entry={e} />)}>
      <span><b>{e.title}</b><small>{st === 'payée' ? `Payée · ${doc.members.find((m) => m.id === e.memberId)?.name}` : `Échéance ${showDate(dueOf(e))}`}{st === 'partielle' && ` · payé ${format(e.amount - remaining(e), e.currency)} sur ${format(e.amount, e.currency)}`}</small></span>
      <strong>{format(st === 'payée' ? e.amount : remaining(e), e.currency)}{late && <em className="tag late">En retard</em>}{e.obligatory && st !== 'payée' && !late && <em className="tag">Prioritaire</em>}</strong></button>
    {st !== 'payée' && <button className="soft" onClick={() => show(<PayForm key={e.id} entry={e} />)}>{e.kind === 'revenu' ? 'Encaisser' : 'Payer'}</button>}
  </div>
}
function PlannedLine({ p }: { p: Planned }) {
  const { today, show, mutate } = useApp()
  const r = p.recurring
  const skip = () => { if (confirm(`Ignorer « ${r.title} » du ${showDate(p.date)} ? Cette échéance ne sera plus proposée.`)) void mutate((d, c) => save(d, 'recurring', { ...r, skipped: [...r.skipped, p.date] }, c), 'Échéance ignorée.') }
  return <div className="bill">
    <button className="line" onClick={() => show(<EntryForm key={r.id + p.date} kind={r.kind} planned={p} />)}><span><b>{r.title}</b><small>Prévu le {showDate(p.date)}, montant à confirmer</small></span>
      <strong>{format(r.amount, r.currency)}{p.date < today && <em className="tag late">À traiter</em>}</strong></button>
    <button className="soft" onClick={() => show(<EntryForm key={r.id + p.date} kind={r.kind} planned={p} />)}>Confirmer</button>
    <button className="soft quiet" onClick={skip}>Ignorer</button>
  </div>
}

export function alerts(doc: Doc, today: string): { text: string; view: 'charges' | 'budget' | 'reglages'; strong: boolean }[] {
  const out: ReturnType<typeof alerts> = []
  const v = monthView(doc, monthOf(today), today), limit = addDays(today, doc.settings.alertDays)
  const late = v.bills.filter((b) => b.kind === 'depense' && dueOf(b) < today).length + v.planned.filter((p) => p.recurring.kind === 'depense' && p.date < today).length
  const soon = live(doc.entries).filter((b) => b.kind === 'depense' && remaining(b) > 0 && dueOf(b) >= today && dueOf(b) <= limit).length + v.planned.filter((p) => p.recurring.kind === 'depense' && p.date >= today && p.date <= limit).length
  if (late) out.push({ text: `${late} charge${late > 1 ? 's' : ''} en retard ou à traiter`, view: 'charges', strong: true })
  if (soon) out.push({ text: `${soon} échéance${soon > 1 ? 's' : ''} dans les ${doc.settings.alertDays} jours`, view: 'charges', strong: false })
  for (const c of CURRENCIES) {
    const b = findBudget(doc, monthOf(today), c)
    const over = b ? budgetView(doc, b).rows.filter((r) => r.left < 0).length : 0
    if (over) out.push({ text: `${over} enveloppe${over > 1 ? 's' : ''} dépassée${over > 1 ? 's' : ''} en ${LABEL[c]}`, view: 'budget', strong: true })
  }
  if (new Set(live(doc.accounts).map((a) => a.currency)).size > 1) {
    const r = rateAt(doc.rates, today)
    if (!r) out.push({ text: 'Aucun taux XOF/CAD : les totaux restent séparés par devise', view: 'reglages', strong: true })
    else if (isStale(r, today, doc.settings.staleDays)) out.push({ text: `Taux du ${showDate(r.date)} à actualiser`, view: 'reglages', strong: true })
  }
  if (live(doc.entries).length) {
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

export function Home() {
  const { doc, month, today, show, go } = useApp()
  const v = monthView(doc, month, today), current = month === monthOf(today)
  if (!live(doc.accounts).length) return <Section title="Bien démarrer">
    <p>Commencez par vos comptes et leur solde. Vous pourrez ensuite saisir revenus, dépenses et factures.</p>
    <div className="menu"><button onClick={() => show(<AccountForm />)}><b>Créer un premier compte</b><small>Banque, espèces, Mobile Money ou épargne</small></button>
      <button onClick={() => go('reglages')}><b>Reprendre une sauvegarde</b><small>Fichier .dk de l’ancienne application, ou .ffos</small></button></div></Section>
  const list = current ? alerts(doc, today) : []
  const goals = live(doc.goals).filter((g) => !g.archived)
  const recent = [...new Set([month, addMonths(month, -5)].map((m) => m.slice(0, 4)))].flatMap((y) => yearRows(doc, y, today))
  const budgets = CURRENCIES.flatMap((c) => { const b = findBudget(doc, month, c); return b ? [{ c, v: budgetView(doc, b) }] : [] })
  const next = [...v.bills.filter((b) => b.kind === 'depense').map((e) => ({ d: dueOf(e), n: <BillLine key={e.id} e={e} /> })), ...v.planned.filter((p) => p.recurring.kind === 'depense').map((p) => ({ d: p.date, n: <PlannedLine key={p.recurring.id + p.date} p={p} /> }))].sort((a, b) => a.d.localeCompare(b.d))
  return <>
    <section className="hero"><span>Trésorerie {current ? 'aujourd’hui' : month > monthOf(today) ? 'à ce jour' : 'fin de mois'}</span><strong className="big"><Total v={v.treasury} /></strong>
      <div className="pair"><div>Reste à vivre constaté<b><Total v={v.livingActual} /></b></div>{v.projection && <div>Fin de mois estimée<b><Total v={v.projection} /></b></div>}</div></section>
    <RateNote v={[v.treasury, v.spent, v.received, v.savings, v.investments]} />
    {list.length > 0 && <ul className="alerts" aria-label="Alertes">{list.map((a) => <li key={a.text} className={a.strong ? 'strong' : ''}><button onClick={() => go(a.view)}>{a.text}<span aria-hidden>›</span></button></li>)}</ul>}
    <div className="tiles">
      <Tile name="Revenus encaissés" v={v.received} /><Tile name="Revenus attendus" v={v.expected} tone="soon" />
      <Tile name="Dépenses payées" v={v.spent} /><Tile name="Factures impayées" v={v.unpaid} tone="soon" />
      <Tile name="Charges prévues" v={v.upcoming} tone="soon" /><Tile name="Reste à vivre prévu" v={v.livingForecast} tone="soon" />
      <Tile name="Capacité d’épargne" v={v.savingCapacity} tone="soon" /><Tile name="Épargne du mois" v={v.saved} extra={v.savingRate === null ? 'Taux non calculable' : `${String(v.savingRate).replace('.', ',')} % des revenus encaissés`} />
    </div>
    <div className="cols">
      <Section title="Prochaines charges" action={<button className="soft" onClick={() => go('charges')}>Tout voir</button>}>{next.length ? next.slice(0, 5).map((x) => x.n) : <Empty>Rien à payer sur ce mois.</Empty>}</Section>
      <Section title="Budget du mois" action={<button className="soft" onClick={() => go('budget')}>Ouvrir</button>}>{budgets.length ? budgets.map(({ c, v: b }) => <div className="bar" key={c}><span>Dépensé <b>{format(b.actual, c)}</b> sur {format(b.revised, c)}</span><progress max={b.revised || 1} value={Math.max(0, b.actual)} className={b.left < 0 ? 'over' : ''} aria-label={'Budget ' + LABEL[c]} /><small className={b.left < 0 ? 'error' : ''}>{b.left < 0 ? 'Dépassement' : 'Reste'} {format(Math.abs(b.left), c)}</small></div>) : <Empty>Aucun budget pour ce mois.</Empty>}</Section>
      <Section title="Épargne et placements" action={<button className="soft" onClick={() => go('comptes')}>Gérer</button>}>
        <div className="pairs"><div><small>Épargne</small><b><Total v={v.savings} /></b></div><div><small>Placements, capital</small><b><Total v={v.investments} /></b></div></div>
        {goals.slice(0, 3).map((g) => <GoalLine key={g.id} g={g} />)}</Section>
      <Section title="Six derniers mois"><div className="scroll"><table><thead><tr><th>Mois</th><th>Encaissé</th><th>Payé</th><th>Écart</th></tr></thead><tbody>
        {Array.from({ length: 6 }, (_, i) => addMonths(month, -i)).map((m) => { const r = recent.find((x) => x.label === m)!; return <tr key={m}><td>{showMonth(m)}</td><td><Total v={r.received} /></td><td><Total v={r.spent} /></td><td><Total v={r.net} /></td></tr> })}
      </tbody></table></div></Section>
    </div></>
}
function GoalLine({ g }: { g: Goal }) {
  const { doc, today } = useApp()
  const v = goalView(doc, g, today)
  return <div className="bar"><span>{g.name}<b>{v.percent} %</b></span><progress max={100} value={v.percent} aria-label={g.name} />
    <small>{format(v.saved, v.currency)} sur {format(g.target, v.currency)}{g.end && ` · ${showMonth(g.end).toLowerCase()}`}{v.monthly && v.left ? ` · ${format(v.monthly, v.currency)} par mois nécessaires` : ''}</small></div>
}

export function Journal() {
  const { doc, month, show } = useApp()
  const [f, setF] = useState<Filters>({}), [all, setAll] = useState(false), [size, setSize] = useState(60)
  const range = all ? {} : { from: month + '-01', to: lastDay(month) }
  const rows = journal(doc, { ...f, ...range, ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}) })
  const set = (k: keyof Filters) => (v: string) => { setSize(60); setF((x) => ({ ...x, [k]: v || undefined })) }
  const active = Object.values(f).filter(Boolean).length
  const opts = (l: string[]) => l.map((x): [string, string] => [x, x])
  const open = (r: (typeof rows)[number]) => {
    if (r.collection === 'entries') { const e = doc.entries.find((x) => x.id === r.id)!; show(<EntryForm key={e.id} kind={e.kind} entry={e} />) }
    else if (r.collection === 'transfers') show(<TransferForm key={r.id} transfer={doc.transfers.find((x) => x.id === r.id)!} />)
    else show(<Sheet title="Ajustement" dirty={false} danger={<DeleteButton name="adjustments" id={r.id} />}><p>{showDate(r.date)} · {r.accounts} · {format(r.amount, r.currency)}</p><p>{r.title}</p></Sheet>)
  }
  return <Section title="Opérations" action={<button className="soft" disabled={!rows.length} onClick={() => confirm('Le fichier CSV contient vos opérations en clair, sans mot de passe. Continuer ?') && download(journalCsv(rows), `journal-${all ? 'complet' : month}.csv`, 'text/csv;charset=utf-8')}>Exporter en CSV</button>}>
    <input type="search" aria-label="Rechercher" placeholder="Rechercher un intitulé, une note, un compte…" value={f.text ?? ''} onChange={(e) => set('text')(e.target.value)} />
    <div className="choice period"><label><input type="radio" name="p" checked={!all} onChange={() => setAll(false)} /><span>{showMonth(month)}</span></label><label><input type="radio" name="p" checked={all} onChange={() => setAll(true)} /><span>Toutes les dates</span></label></div>
    <details><summary>Filtres{active ? ` (${active})` : ''}</summary><div className="filters">
      <Pick label="Type" name="t" value={f.type ?? ''} set={set('type')} empty="Tous" options={opts(['Dépense', 'Revenu', 'Virement', 'Change', 'Ajustement'])} />
      <Pick label="Statut" name="s" value={f.status ?? ''} set={set('status')} empty="Tous" options={opts(['payée', 'partielle', 'impayée', 'encaissé', 'partiel', 'attendu', 'effectué'])} />
      <Pick label="Personne" name="m" value={f.memberId ?? ''} set={set('memberId')} empty="Tout le foyer" options={memberOptions(doc)} />
      <Pick label="Compte" name="a" value={f.accountId ?? ''} set={set('accountId')} empty="Tous" options={accountOptions(doc)} />
      <Pick label="Catégorie" name="c" value={f.categoryId ?? ''} set={set('categoryId')} empty="Toutes" options={<>{categoryOptions(doc, 'depense')}{categoryOptions(doc, 'revenu')}</>} />
      <div className="field"><label htmlFor="ff">Du</label><input id="ff" type="date" value={f.from ?? ''} onChange={(e) => set('from')(e.target.value)} /></div>
      <div className="field"><label htmlFor="ft">Au</label><input id="ft" type="date" value={f.to ?? ''} onChange={(e) => set('to')(e.target.value)} /></div>
      <button className="soft" onClick={() => setF({})}>Effacer</button></div></details>
    <p>{rows.length} opération{rows.length > 1 ? 's' : ''}</p>
    {rows.slice(0, size).map((r) => <button key={r.id} className="line" onClick={() => open(r)}><span><b>{r.title}</b><small>{showDate(r.date)} · {[r.type === 'Dépense' ? r.category : r.type, r.member, r.accounts].filter(Boolean).join(' · ')}</small></span>
      <strong className={r.sign > 0 ? 'green' : ''}>{r.sign > 0 ? '+ ' : r.sign < 0 ? '− ' : ''}{format(r.amount, r.currency)}<em className={'tag ' + (r.status === 'impayée' || r.status === 'partielle' ? 'late' : '')}>{r.status}</em></strong></button>)}
    {!rows.length && <Empty>Aucune opération ne correspond.</Empty>}
    {rows.length > size && <button className="soft wide" onClick={() => setSize(size + 100)}>Afficher plus</button>}
  </Section>
}

export function Charges() {
  const { doc, month, today, show } = useApp()
  const v = monthView(doc, month, today), start = month + '-01', end = lastDay(month)
  const bills = v.bills.filter((b) => b.kind === 'depense').sort((a, b) => Number(b.obligatory) - Number(a.obligatory) || dueOf(a).localeCompare(dueOf(b)))
  const late = bills.filter((b) => dueOf(b) < today), open = bills.filter((b) => dueOf(b) >= today)
  const planned = v.planned.filter((p) => p.recurring.kind === 'depense'), income = v.bills.filter((b) => b.kind === 'revenu'), incomePlan = v.planned.filter((p) => p.recurring.kind === 'revenu')
  const paid = live(doc.entries).filter((e) => e.kind === 'depense' && statusOf(e) === 'payée' && (e.due || e.recurringId) && dueOf(e) >= start && dueOf(e) <= end)
  const rec = live(doc.recurring)
  const per = CURRENCIES.map((c) => {
    const e = [...bills, ...paid].filter((x) => x.currency === c), p = planned.filter((x) => x.recurring.currency === c)
    const due = sum(e.map((x) => x.amount)) + sum(p.map((x) => x.recurring.amount)), done = sum(e.map((x) => x.amount - remaining(x)))
    return { c, due, done }
  }).filter((x) => x.due)
  const Group = ({ title, children, n }: { title: string; n: number; children: ReactNode }) => n ? <><h3>{title} ({n})</h3>{children}</> : null
  return <>
    <Section title="Charges à payer" action={<button className="cta small" onClick={() => show(<EntryForm kind="depense" preset={{ mode: 'impayee' }} />)}><Plus size={16} />Facture</button>}>
      {per.map((x) => <div className="totals" key={x.c}><div><small>Total dû et prévu</small><b>{format(x.due, x.c)}</b></div><div><small>Payé</small><b>{format(x.done, x.c)}</b></div><div><small>Reste</small><b>{format(x.due - x.done, x.c)}</b></div></div>)}
      <Group title="En retard" n={late.length}>{late.map((e) => <BillLine key={e.id} e={e} />)}</Group>
      <Group title="Impayées et partielles" n={open.length}>{open.map((e) => <BillLine key={e.id} e={e} />)}</Group>
      <Group title="Prévues, à confirmer" n={planned.length}>{planned.map((p) => <PlannedLine key={p.recurring.id + p.date} p={p} />)}</Group>
      <Group title="Payées" n={paid.length}>{paid.map((e) => <BillLine key={e.id} e={e} />)}</Group>
      {!bills.length && !planned.length && !paid.length && <Empty>Aucune facture ni échéance pour ce mois.</Empty>}
    </Section>
    {(income.length > 0 || incomePlan.length > 0) && <Section title="Revenus attendus">{income.map((e) => <BillLine key={e.id} e={e} />)}{incomePlan.map((p) => <PlannedLine key={p.recurring.id + p.date} p={p} />)}</Section>}
    <Section title="Charges et revenus récurrents" action={<span className="actions"><button className="soft" onClick={() => show(<RecurringForm kind="revenu" />)}>+ Revenu</button><button className="soft" onClick={() => show(<RecurringForm />)}>+ Charge</button></span>}>
      {rec.map((r) => { const n = nextDue(doc, r, today); return <button key={r.id} className="line" onClick={() => show(<RecurringForm key={r.id} item={r} />)}><span><b>{r.title}</b><small>{r.frequency === 'perso' ? `Tous les ${r.every} ${r.unit}` : FREQUENCIES[r.frequency]}{r.archived ? ' · archivée' : n ? ` · prochaine à traiter le ${showDate(n)}` : ' · terminée'}</small></span><strong className={r.kind === 'revenu' ? 'green' : ''}>{format(r.amount, r.currency)}</strong></button> })}
      {!rec.length && <Empty>Ajoutez l’aide-ménagère, le loyer, la CIE, les salaires… Ils seront proposés à chaque échéance.</Empty>}
    </Section></>
}

export function BudgetScreen() {
  const { doc, month, today, show } = useApp()
  const [currency, setCurrency] = useState<Currency>(doc.settings.country === 'CA' ? 'CAD' : 'XOF')
  const b = findBudget(doc, month, currency), v = b && budgetView(doc, b), past = month < monthOf(today)
  const name = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? ''
  return <>
    <div className="switcher" role="group" aria-label="Devise du budget">{CURRENCIES.map((c) => <button key={c} aria-pressed={currency === c} onClick={() => setCurrency(c)}>Budget {LABEL[c]}</button>)}</div>
    <Section title={showMonth(month)} action={!past && <button className="cta small" onClick={() => show(<BudgetForm key={month + currency} month={month} currency={currency} />)}>{b ? 'Réviser' : 'Préparer'}</button>}>
      {past && b && <p>Mois terminé : ce budget est figé.</p>}
      {!v && <Empty>{past ? 'Aucun budget n’a été établi pour ce mois.' : 'Aucun budget. Une proposition sera préparée à partir du mois précédent et de vos charges récurrentes.'}</Empty>}
      {v && b && <><div className="totals"><div><small>Initial</small><b>{format(v.initial, currency)}</b></div><div><small>Révisé</small><b>{format(v.revised, currency)}</b></div><div><small>Payé</small><b>{format(v.actual, currency)}</b></div><div><small>Solde budgétaire</small><b className={v.left < 0 ? 'error' : ''}>{format(v.left, currency)}</b></div></div>
        <p>{DEFINITIONS['Solde budgétaire']} Revenus prévus : {format(b.income.revised, currency)}.</p>
        {v.rows.map((r) => <div className="bar" key={r.categoryId}><span>{name(r.categoryId)}<b>{format(r.actual, currency)} / {format(r.revised, currency)}</b></span><progress max={r.revised || 1} value={Math.max(0, r.actual)} className={r.left < 0 ? 'over' : ''} aria-label={name(r.categoryId)} />
          <small className={r.left < 0 ? 'error' : ''}>{r.left < 0 ? 'Dépassement' : 'Reste'} {format(Math.abs(r.left), currency)}{r.initial !== r.revised && ` · initial ${format(r.initial, currency)}`}</small></div>)}
        {v.outside.length > 0 && <><h3>Hors budget</h3>{v.outside.map((o) => <div className="bar" key={o.categoryId}><span>{name(o.categoryId)}<b className="error">{format(o.actual, currency)}</b></span></div>)}</>}</>}
    </Section></>
}

export function Accounts() {
  const { doc, today, show } = useApp()
  const list = live(doc.accounts), goals = live(doc.goals)
  const Row = ({ a }: { a: Account }) => <button className="line" onClick={() => show(<AccountSheet key={a.id} account={a} />)}><span><b>{a.name}</b><small>{ACCOUNT_TYPES[a.type]} · {doc.members.find((m) => m.id === a.ownerId)?.name}{a.archived && ' · archivé'}</small></span><strong className={balance(doc, a, today) < 0 ? 'error' : ''}>{format(balance(doc, a, today), a.currency)}</strong></button>
  return <>
    <Section title="Comptes" action={<span className="actions"><button className="soft" onClick={() => show(<TransferForm />)}>Virement</button><button className="cta small" onClick={() => show(<AccountForm />)}><Plus size={16} />Compte</button></span>}>
      {list.length ? [...list].sort((a, b) => Number(a.archived) - Number(b.archived)).map((a) => <Row key={a.id} a={a} />) : <Empty>Aucun compte.</Empty>}</Section>
    {(['projet', 'placement'] as const).map((k) => <Section key={k} title={k === 'projet' ? 'Projets et épargne' : 'Placements'} action={<button className="soft" onClick={() => show(<GoalForm key={k} kind={k} />)}>{k === 'projet' ? '+ Projet' : '+ Placement'}</button>}>
      {k === 'placement' && <p>Seul le capital versé est suivi. La valeur de marché et le rendement ne sont pas encore gérés.</p>}
      {goals.filter((g) => g.kind === k).map((g) => <div className="goal" key={g.id}><GoalLine g={g} /><span className="actions"><button className="soft" onClick={() => show(<TransferForm key={g.id} toId={g.accountId} />)}>Verser</button><button className="soft" onClick={() => show(<TransferForm key={g.id + 'r'} fromId={g.accountId} />)}>Retirer</button><button className="soft quiet" onClick={() => show(<GoalForm key={g.id} goal={g} />)}>Modifier</button></span></div>)}
      {!goals.some((g) => g.kind === k) && <Empty>{k === 'projet' ? 'Fonds d’urgence, études, installation au Canada…' : 'Aucun placement suivi.'}</Empty>}</Section>)}
  </>
}
function AccountSheet({ account }: { account: Account }) {
  const { doc, today, show } = useApp()
  const [n, setN] = useState(30), m = movements(doc, account.id)
  return <Sheet title={account.name} dirty={false}><p>Solde calculé au {showDate(today)}</p><strong className="big dark">{format(balance(doc, account, today), account.currency)}</strong>
    <span className="actions"><button type="button" className="soft" onClick={() => show(<ReconcileForm account={account} />)}>Rapprocher</button><button type="button" className="soft" onClick={() => show(<AccountForm key={account.id} account={account} />)}>Modifier</button></span>
    <div className="moves">{m.slice(0, n).map((x, i) => <div className="move" key={i}><span>{x.label}<small>{showDate(x.date)}</small></span><b className={x.amount > 0 ? 'green' : ''}>{x.amount > 0 ? '+ ' : ''}{format(x.amount, account.currency)}</b></div>)}
      <div className="move"><span>Solde d’ouverture<small>{showDate(account.openingDate)}</small></span><b>{format(account.opening, account.currency)}</b></div></div>
    {m.length > n && <button type="button" className="soft wide" onClick={() => setN(n + 100)}>Afficher plus</button>}</Sheet>
}

export function Reports() {
  const { doc, month, today } = useApp()
  const [year, setYear] = useState(false), [cat, setCat] = useState('cat-eau')
  const period = year ? month.slice(0, 4) : month, rows = yearRows(doc, month.slice(0, 4), today)
  const labels: Record<string, string> = Object.fromEntries([...doc.categories, ...doc.members].map((x) => [x.id, x.name]))
  const Break = ({ title, kind, by }: { title: string; kind: 'depense' | 'revenu'; by: 'categoryId' | 'memberId' | 'nature' }) => {
    const l = breakdown(doc, period, kind, by, today), total = sum(l.map((x) => x.value.total))
    return <Section title={title}>{l.length ? l.map((x) => <div className="bar" key={x.key}><span>{labels[x.key] ?? (x.key === 'fixe' ? 'Fixes' : 'Variables')}<b><Total v={x.value} />{total > 0 && x.value.total > 0 && ` · ${Math.round((x.value.total * 100) / total)} %`}</b></span><progress max={total || 1} value={x.value.total} aria-label={labels[x.key] ?? x.key} /></div>) : <Empty>Rien sur cette période.</Empty>}</Section>
  }
  const track = Array.from({ length: 12 }, (_, i) => addMonths(month, -i)).map((m) => ({ m, list: live(doc.entries).filter((e) => (e.categoryId === cat || doc.categories.find((c) => c.id === e.categoryId)?.parentId === cat) && monthOf(e.date) === m) })).filter((x) => x.list.length)
  return <>
    <div className="switcher" role="group" aria-label="Période"><button aria-pressed={!year} onClick={() => setYear(false)}>{showMonth(month)}</button><button aria-pressed={year} onClick={() => setYear(true)}>Année {month.slice(0, 4)}</button></div>
    <div className="cols"><Break title="Dépenses par catégorie" kind="depense" by="categoryId" /><Break title="Revenus par source" kind="revenu" by="categoryId" /><Break title="Fixes et variables" kind="depense" by="nature" /><Break title="Dépenses par personne" kind="depense" by="memberId" /></div>
    <Section title="Suivre un poste"><Pick label="Catégorie" name="track" value={cat} set={setCat} options={categoryOptions(doc, 'depense', cat)} />
      {track.length ? <div className="scroll"><table><thead><tr><th>Mois</th><th>Factures</th><th>Montants</th></tr></thead><tbody>{track.map(({ m, list }) => <tr key={m}><td>{showMonth(m)}</td><td>{list.length}</td><td>{CURRENCIES.map((c) => { const s = sum(list.filter((e) => e.currency === c).map((e) => e.amount)); return s ? <span className="nb" key={c}>{format(s, c)} </span> : null })}</td></tr>)}</tbody></table></div> : <Empty>Aucune facture sur les douze derniers mois.</Empty>}</Section>
    <Section title={'Bilan ' + month.slice(0, 4)} action={<button className="soft" onClick={() => window.print()}>Imprimer ou PDF</button>}><div className="scroll"><table><thead><tr><th>Mois</th><th>Encaissé</th><th>Payé</th><th>Écart</th><th>Épargné</th></tr></thead><tbody>{rows.map((r) => <tr key={r.label}><td>{r.label.length === 4 ? 'Total' : showMonth(r.label)}</td><td><Total v={r.received} /></td><td><Total v={r.spent} /></td><td><Total v={r.net} /></td><td><Total v={r.saved} /></td></tr>)}</tbody></table></div></Section>
    <RateNote v={rows.flatMap((r) => [r.received, r.spent])} /></>
}
