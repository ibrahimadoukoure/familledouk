import { useMemo, useState, type ReactNode } from 'react'
import { ArrowLeftRight, CalendarPlus, HandCoins, Plus, Scale, X } from 'lucide-react'
import { CURRENCIES, format, LABEL, sum, type Currency } from '../domain/money'
import { addDays, addMonths, daysBetween, lastDay, monthOf, showDate, showMonth } from '../domain/dates'
import { ACCOUNT_TYPES, FREQUENCIES, isSaving, isUnused, LIQUID, SOURCES } from '../domain/defaults'
import { balance, breakdown, consolidate, dueOf, flows, live, monthView, movements, remaining, statusOf, yearRows } from '../domain/engine'
import { budgetView, findBudget } from '../domain/budget'
import { journal, type Filters } from '../domain/journal'
import { journalCsv } from '../domain/csv'
import { nextDue } from '../domain/recurring'
import { autoPays, movePayday } from '../domain/upkeep'
import type { Account } from '../domain/types'
import { FlowBars } from './charts'
import { ask } from './ask'
import { AccountForm, BudgetForm, DeleteButton, EntryForm, RecurringForm, TransferForm } from './forms'
import { ReconcileForm, Reconciliation } from './reconcile'
import { CompareScreen, ReportScreen } from './report'
import { Changes, LineSheet, Status } from './ticks'
import { budgetChanges, budgetLines } from '../domain/pilot'
import { lineOf, quickView } from '../domain/quick'
import { setSettings } from '../domain/commands'
import { ACCOUNT_ICONS, CategoryIcon } from './icons'
import { accountOptions, categoryOptions, Check, memberOptions, Pick, Scroll, Sheet, Text, useSubmit } from './kit'
import { download } from './files'
import { Disputes } from './disputes'
import { atClose, BillLine, billsOf, Empty, PlannedLine, Ranking, RateNote, Section } from './parts'
import { ChargesForm } from './setup'
import { StatementForm } from './statement'
import { debtDues } from '../domain/debts'
import { reminders, toIcs } from '../domain/ics'
import { EyeButton, Secret, Veil } from './secret'
import { Total, useApp } from './state'

const dayName = (d: string, today: string) => (d === today ? 'Aujourd’hui, ' : d === addDays(today, -1) ? 'Hier, ' : '') + new Date(d + 'T00:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', ...(d.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}), timeZone: 'UTC' })
export function Journal() {
  const { doc, month, today, show, go, filters } = useApp()
  const [f, setF] = useState<Filters>(filters), [all, setAll] = useState(false), [size, setSize] = useState(60)
  const range = all || f.paidIn || f.month ? {} : { from: month + '-01', to: lastDay(month) }
  const rows = journal(doc, { ...f, ...range, ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}) })
  const set = (k: keyof Filters) => (v: string) => { setSize(60); setF((x) => ({ ...x, [k]: v || undefined })) }
  const active = Object.values(f).filter(Boolean).length
  const opts = (l: string[]) => l.map((x): [string, string] => [x, x])
  const days = rows.slice(0, size).reduce<[string, typeof rows][]>((acc, r) => { const last = acc.at(-1); if (last?.[0] === r.date) last[1].push(r); else acc.push([r.date, [r]]); return acc }, [])
  // Derrière un total de l'accueil : la somme des paiements du mois, même quand une facture est réglée en plusieurs fois.
  const paid = useMemo(() => {
    if (!f.month) return []
    const ids = new Set(rows.map((r) => r.id)), out = new Map<string, number>()
    for (const x of flows(doc)) if (x.month === f.month && ids.has(x.ref)) out.set(x.kind + ' ' + x.currency, (out.get(x.kind + ' ' + x.currency) ?? 0) + x.amount)
    return [...out].map(([k, n]) => [...k.split(' '), n] as [string, Currency, number])
  }, [doc, f.month, rows])
  const open = (r: (typeof rows)[number]) => {
    if (r.collection === 'entries') { const e = doc.entries.find((x) => x.id === r.id)!; show(<EntryForm key={e.id} kind={e.kind} entry={e} />) }
    else if (r.collection === 'debts') go('dettes')
    else if (r.collection === 'transfers') show(<TransferForm key={r.id} transfer={doc.transfers.find((x) => x.id === r.id)!} />)
    else show(<Sheet title="Ajustement" dirty={false} danger={<DeleteButton name="adjustments" id={r.id} />}><p>{showDate(r.date)} · {r.accounts} · {format(r.amount, r.currency)}</p><p>{r.title}</p></Sheet>)
  }
  return <Section title="Opérations" action={<span className="actions"><EyeButton /><button className="soft" onClick={() => show(<StatementForm />)}>Importer un relevé</button><button className="soft" disabled={!rows.length} onClick={async () => await ask('Le fichier CSV contient vos opérations en clair, sans mot de passe.', 'Exporter') && download(journalCsv(rows), `journal-${all ? 'complet' : month}.csv`, 'text/csv;charset=utf-8')}>Exporter en CSV</button></span>}>
    <input type="search" aria-label="Rechercher" placeholder="Intitulé, motif, bénéficiaire, compte…" value={f.text ?? ''} onChange={(e) => set('text')(e.target.value)} />
    {(f.month || f.unplanned || f.unjustified) && <button className="chip" onClick={() => setF((x) => ({ ...x, month: undefined, unplanned: undefined, unjustified: undefined }))}>{f.unplanned ? 'Dépenses non prévues' : f.unjustified ? 'Motif à préciser' : 'Budget'}{f.month && ` de ${showMonth(f.month).toLowerCase()}`}{f.categoryId && ` · ${doc.categories.find((c) => c.id === f.categoryId)?.name}`}<X aria-hidden /><span className="sr">, retirer ce filtre</span></button>}
    {f.paidIn && <button className="chip" onClick={() => setF((x) => ({ ...x, paidIn: undefined }))}>Payé en {f.paidIn.length === 4 ? f.paidIn : showMonth(f.paidIn).toLowerCase()}{f.categoryId && ` · ${doc.categories.find((c) => c.id === f.categoryId)?.name}`}<X aria-hidden /><span className="sr">, retirer ce filtre</span></button>}
    <div className="choice period"><label><input type="radio" name="p" checked={!all && !f.paidIn && !f.month} onChange={() => { setAll(false); set('paidIn')(''); set('month')('') }} /><span>{showMonth(month)}</span></label><label><input type="radio" name="p" checked={all && !f.paidIn && !f.month} onChange={() => { setAll(true); set('paidIn')(''); set('month')('') }} /><span>Toutes les dates</span></label></div>
    <details><summary>Filtres{active ? ` (${active})` : ''}</summary><div className="filters">
      <Pick label="Type" name="t" value={f.type ?? ''} set={set('type')} empty="Tous" options={opts(['Dépense', 'Revenu', 'Virement', 'Change', 'Ajustement', 'Dette ou prêt'])} />
      <Pick label="Statut" name="s" value={f.status ?? ''} set={set('status')} empty="Tous" options={opts(['payée', 'partielle', 'impayée', 'encaissé', 'partiel', 'attendu', 'effectué'])} />
      <Pick label="Personne" name="m" value={f.memberId ?? ''} set={set('memberId')} empty="Tout le foyer" options={memberOptions(doc)} />
      <Pick label="Compte" name="a" value={f.accountId ?? ''} set={set('accountId')} empty="Tous" options={accountOptions(doc)} />
      <Pick label="Catégorie" name="c" value={f.categoryId ?? ''} set={set('categoryId')} empty="Toutes" options={<>{categoryOptions(doc, 'depense')}{categoryOptions(doc, 'revenu')}</>} />
      <Pick label="Source du financement" name="o" value={f.source ?? ''} set={set('source')} empty="Toutes" options={Object.entries(SOURCES)} />
      <Pick label="Nature" name="n" value={f.unplanned ?? ''} set={set('unplanned')} empty="Toutes" options={[['1', 'Non prévues']]} />
      <div className="field"><label htmlFor="fmin">Montant à partir de</label><input id="fmin" inputMode="decimal" value={f.min ?? ''} onChange={(e) => set('min')(e.target.value)} /></div>
      <div className="field"><label htmlFor="fmax">Montant jusqu’à</label><input id="fmax" inputMode="decimal" value={f.max ?? ''} onChange={(e) => set('max')(e.target.value)} /></div>
      <div className="field"><label htmlFor="ff">Du</label><input id="ff" type="date" value={f.from ?? ''} onChange={(e) => set('from')(e.target.value)} /></div>
      <div className="field"><label htmlFor="ft">Au</label><input id="ft" type="date" value={f.to ?? ''} onChange={(e) => set('to')(e.target.value)} /></div>
      <button className="soft" onClick={() => setF({})}>Effacer</button></div></details>
    <p>{rows.length} opération{rows.length > 1 ? 's' : ''}{paid.map(([k, c, n]) => <span key={k + c}> · {k === 'revenu' ? <><Secret>{format(n, c)}</Secret> reçus</> : `${format(n, c)} payés`} en {showMonth(f.month!).toLowerCase()}</span>)}</p>
    {days.map(([day, list]) => <div key={day}><h3 className="day">{dayName(day, today)}</h3>{list.map((r) => <button key={r.id} className="line" onClick={() => open(r)}>{r.collection === 'entries' ? <CategoryIcon doc={doc} id={r.categoryId} /> : <i className="cat" aria-hidden>{r.collection === 'transfers' ? <ArrowLeftRight /> : r.collection === 'debts' ? <HandCoins /> : <Scale />}</i>}<span><b>{r.title}</b><small>{[r.type === 'Dépense' ? r.category : r.type, r.beneficiary, r.reason !== r.title && r.reason, r.member, r.accounts, r.refunded && `remboursé ${format(r.refunded, r.currency)}`].filter(Boolean).join(' · ')}</small></span>
      <strong className={r.sign > 0 ? 'green' : ''}>{r.type === 'Dépense' ? `− ${format(r.amount, r.currency)}` : <Secret>{r.sign > 0 ? '+ ' : ''}{format(r.amount, r.currency)}</Secret>}<em className={'tag ' + (r.status === 'impayée' || r.status === 'partielle' ? 'late' : '')}>{r.status}</em></strong></button>)}</div>)}
    {!rows.length && <Empty>Aucune opération ne correspond.</Empty>}
    {rows.length > size && <button className="soft wide" onClick={() => setSize(size + 100)}>Afficher plus</button>}
  </Section>
}

/** Échéances des trois prochains mois vers l'agenda du téléphone. */
function AgendaForm() {
  const { doc, today, close, toast } = useApp(), [amounts, setAmounts] = useState(false), list = useMemo(() => reminders(doc, today), [doc, today])
  return <Sheet title="Rappels dans l’agenda" dirty={false} submit={list.length ? 'Créer le fichier' : undefined} onSubmit={() => { download(toIcs(list, new Date().toISOString(), amounts), `echeances-${today}.ics`, 'text/calendar;charset=utf-8'); close(); toast('Ouvrez le fichier pour l’ajouter à votre agenda.') }}>
    {list.length ? <><p>{list.length} échéance{list.length > 1 ? 's' : ''} jusqu’au {showDate(list.at(-1)!.date)}, rappel la veille à 9 h.</p><Check label="Écrire les montants" value={amounts} set={setAmounts} /></> : <Empty>Aucune échéance à venir.</Empty>}</Sheet>
}

export function Charges() {
  const { doc, month, today, show, go } = useApp()
  const [mode, setMode] = useState<'liste' | 'calendrier' | 'regulieres'>('liste')
  const v = monthView(doc, month, today), start = month + '-01', end = lastDay(month)
  const bills = v.bills.filter((b) => b.kind === 'depense').sort((a, b) => Number(b.obligatory) - Number(a.obligatory) || dueOf(a).localeCompare(dueOf(b)))
  const late = bills.filter((b) => dueOf(b) < today), open = bills.filter((b) => dueOf(b) >= today)
  const planned = v.planned.filter((p) => p.recurring.kind === 'depense'), owed = month < monthOf(today) ? [] : debtDues(doc, end).filter((x) => month === monthOf(today) || x.date >= start)
  const paid = live(doc.entries).filter((e) => e.kind === 'depense' && statusOf(e) === 'payée' && (e.due || e.recurringId) && dueOf(e) >= start && dueOf(e) <= end)
  const rec = live(doc.recurring).filter((r) => r.kind === 'depense')
  const per = CURRENCIES.map((c) => {
    const e = [...bills, ...paid].filter((x) => x.currency === c), p = planned.filter((x) => x.recurring.currency === c)
    const due = sum(e.map((x) => x.amount)) + sum(p.map((x) => x.amount)), done = sum(e.map((x) => x.amount - remaining(x)))
    return { c, due, done }
  }).filter((x) => x.due)
  const Group = ({ title, children, n }: { title: string; n: number; children: ReactNode }) => n ? <><h3>{title} ({n})</h3>{children}</> : null
  const list = <Section title="Charges à payer" action={<span className="actions"><button className="soft" onClick={() => show(<AgendaForm />)}><CalendarPlus />Agenda</button><button className="cta small" onClick={() => show(<EntryForm kind="depense" preset={{ mode: 'impayee' }} />)}><Plus />Facture</button></span>}>
      {v.unpaidAtClose && <p className="ratenote">{atClose(v, month)}</p>}
      {per.map((x) => <div className="due" key={x.c}><div className="totals"><div><small>Total dû et prévu</small><b>{format(x.due, x.c)}</b></div><div><small>Payé</small><b>{format(x.done, x.c)}</b></div><div><small>Reste</small><b>{format(x.due - x.done, x.c)}</b></div></div><progress max={x.due} value={x.done} aria-label={`Part payée en ${LABEL[x.c]}`} /></div>)}
      <Group title="En retard" n={late.length}>{late.map((e) => <BillLine key={e.id} e={e} />)}</Group>
      <Group title="Impayées et partielles" n={open.length}>{open.map((e) => <BillLine key={e.id} e={e} />)}</Group>
      <Group title="Prévues, à confirmer" n={planned.length}>{planned.map((p) => <PlannedLine key={p.recurring.id + p.date} p={p} />)}</Group>
      <Group title="Dettes et tontines" n={owed.length}>{owed.map((x) => <button className="line" key={x.debt.id + x.date} onClick={() => go('dettes')}><i className="cat" aria-hidden><HandCoins /></i><span><b>{x.debt.name}</b><small>{showDate(x.date)}</small></span><strong><Secret>{format(x.amount, x.debt.currency)}</Secret>{x.date < today && <em className="tag late">En retard</em>}</strong></button>)}</Group>
      <Group title="Payées" n={paid.length}>{paid.map((e) => <BillLine key={e.id} e={e} />)}</Group>
      {!bills.length && !planned.length && !paid.length && !owed.length && <Empty>Aucune facture ni échéance pour ce mois.</Empty>}
    </Section>
  return <><Disputes />
    <div className="switcher" role="group" aria-label="Présentation">{([['liste', 'Liste'], ['calendrier', 'Calendrier'], ['regulieres', 'Récurrentes']] as const).map(([k, l]) => <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}</div>
    {mode === 'liste' && list}
    {mode === 'calendrier' && <Calendar key={month} />}
    {mode === 'regulieres' && <Section title="Charges récurrentes" action={<span className="actions"><button className="soft" onClick={() => show(<ChargesForm />)}>Charges habituelles</button><button className="cta small" onClick={() => show(<RecurringForm />)}><Plus />Charge</button></span>}>
      {rec.map((r) => { const n = nextDue(doc, r, today); return <button key={r.id} className="line" onClick={() => show(<RecurringForm key={r.id} item={r} />)}><CategoryIcon doc={doc} id={r.categoryId} /><span><b>{r.title}</b><small>{r.nature === 'fixe' ? 'Fixe' : 'Variable'} · {r.frequency === 'perso' ? `tous les ${r.every} ${r.unit}` : FREQUENCIES[r.frequency].toLowerCase()}{r.archived ? ' · archivée' : n ? ` · prochaine à traiter le ${showDate(n)}` : ' · terminée'}</small></span><strong>{format(r.amount, r.currency)}</strong></button> })}
      {!rec.length && <Empty>Ajoutez l’aide-ménagère, le loyer, la CIE… Ils seront proposés à chaque échéance, jamais débités sans votre accord.</Empty>}
    </Section>}</>
}

/** Échéances du mois, revenus attendus compris. Toucher un jour affiche son détail. */
function Calendar() {
  const { doc, month, today, show } = useApp()
  const v = monthView(doc, month, today), start = month + '-01', end = lastDay(month)
  const items = [...billsOf(doc, month).map((e) => ({ d: dueOf(e), kind: e.kind, done: statusOf(e) === 'payée', amount: e.amount, currency: e.currency, node: <BillLine key={e.id} e={e} /> })),
    ...v.planned.filter((p) => p.date >= start).map((p) => ({ d: p.date, kind: p.recurring.kind, done: false, amount: p.amount, currency: p.recurring.currency, node: <PlannedLine key={p.recurring.id + p.date} p={p} /> }))]
  const [day, setDay] = useState(month === monthOf(today) ? today : items[0]?.d ?? start)
  const lead = (new Date(start + 'T00:00:00Z').getUTCDay() + 6) % 7, days = Array.from({ length: daysBetween(start, end) + 1 }, (_, i) => addDays(start, i)), chosen = items.filter((x) => x.d === day)
  return <Section title="Calendrier des échéances" action={<button className="cta small" onClick={() => show(<EntryForm key={day} kind="depense" preset={{ mode: 'impayee', due: day }} />)}><Plus />Facture</button>}>
    <div className="calendar"><div className="week" aria-hidden>{['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x, i) => <span key={i}>{x}</span>)}</div>
      <div className="grid">{days.map((d, i) => { const l = items.filter((x) => x.d === d), wait = l.filter((x) => !x.done), out = consolidate(doc, wait.filter((x) => x.kind === 'depense'), today)
        return <button key={d} style={i ? undefined : { gridColumnStart: lead + 1 }} aria-pressed={d === day} className={(d === today ? 'now ' : '') + (wait.some((x) => x.kind === 'depense' && x.d < today) ? 'late' : '')} onClick={() => setDay(d)}
          aria-label={`${dayName(d, today)} : ${l.length ? `${l.length} échéance${l.length > 1 ? 's' : ''}${out.total ? `, ${format(out.total, out.currency)} à payer` : ''}` : 'aucune échéance'}`}>
          <b>{i + 1}</b><span className="dots" aria-hidden>{l.slice(0, 4).map((x, k) => <i key={k} className={x.done ? 'done' : x.kind === 'revenu' ? 'in' : 'out'} />)}</span></button> })}</div></div>
    <p className="legend"><i className="dot-key out" />À payer<i className="dot-key in" />À encaisser<i className="dot-key done" />Réglé</p>
    <h3 className="day">{dayName(day, today)}</h3>{chosen.map((x) => x.node)}{!chosen.length && <Empty>Aucune échéance ce jour.</Empty>}</Section>
}

export function BudgetScreen() {
  const { doc, month, today, show, go, mutate } = useApp()
  const [currency, setCurrency] = useState<Currency>(doc.settings.country === 'CA' ? 'CAD' : 'XOF')
  const b = findBudget(doc, month, currency), v = b && budgetView(doc, b), past = month < monthOf(today), days = month === monthOf(today) ? daysBetween(today, lastDay(month)) + 1 : 0
  const name = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? ''
  // Lecture dans la devise du budget affiché, même si les totaux de l'application sont dans l'autre.
  const seen = useMemo(() => (doc.settings.displayCurrency === currency ? doc : { ...doc, settings: { ...doc.settings, displayCurrency: currency } }), [doc, currency]), status = useMemo(() => new Map(budgetLines(seen, quickView(seen, month, today)).map((l) => [l.categoryId, l])), [seen, month, today]), changes = b ? budgetChanges(b) : []
  const detail = async (id: string) => { if (doc.settings.displayCurrency !== currency) await mutate((d) => setSettings(d, { displayCurrency: currency })); show(<LineSheet key={id} line={lineOf(seen, id, month, today)} />) }
  return <>
    <div className="switcher" role="group" aria-label="Devise du budget">{CURRENCIES.map((c) => <button key={c} aria-pressed={currency === c} onClick={() => setCurrency(c)}>Budget {LABEL[c]}</button>)}</div>
    <Section title={showMonth(month)} action={!past && <button className="cta small" onClick={() => show(<BudgetForm key={month + currency} month={month} currency={currency} />)}>{b ? 'Réviser' : 'Préparer'}</button>}>
      {past && b && <p>Mois terminé : ce budget est figé.</p>}
      {!v && <Empty>{past ? 'Aucun budget n’a été établi pour ce mois.' : 'Aucun budget pour ce mois.'}</Empty>}
      {v && b && <><div className="totals"><div><small>Initial</small><b>{format(v.initial, currency)}</b></div><div><small>Révisé</small><b>{format(v.revised, currency)}</b></div><div><small>Payé</small><b>{format(v.actual, currency)}</b></div><div><small>Solde budgétaire</small><b className={v.left < 0 ? 'error' : ''}>{format(v.left, currency)}</b></div></div>
        <div className="bar main"><progress max={v.revised || 1} value={Math.max(0, v.actual)} className={v.left < 0 ? 'over' : ''} aria-label="Budget utilisé" /><small>{v.revised ? Math.round((v.actual * 100) / v.revised) : 0} % utilisé{v.left > 0 && days > 0 && `, soit ${format(Math.floor(v.left / days), currency)} par jour jusqu’à la fin du mois`}</small></div>
        <p>Revenus prévus : <Secret>{format(b.income.revised, currency)}</Secret></p>
        {v.rows.map((r) => { const l = status.get(r.categoryId); return <div className="budgetrow" key={r.categoryId}><button className="bar tap" onClick={() => go('journal', { categoryId: r.categoryId, paidIn: month })}><CategoryIcon doc={doc} id={r.categoryId} /><span>{name(r.categoryId)}<b>{format(r.actual, currency)} / {format(r.revised, currency)}</b></span><progress max={r.revised || 1} value={Math.max(0, r.actual)} className={r.left < 0 ? 'over' : ''} aria-label={name(r.categoryId)} />
          <small className={r.left < 0 ? 'error' : ''}>{r.left < 0 ? 'Dépassement' : 'Reste'} {format(Math.abs(r.left), currency)}{r.initial !== r.revised && ` · initial ${format(r.initial, currency)}`}{r.revised > 0 && ` · ${Math.round((r.actual * 100) / r.revised)} %`}</small></button>
          <span className="budgetfoot">{l ? <Status light={l.light} text={l.hidden ? 'Au-delà du budget initial' : l.text} /> : <Status light="neutre" text="Sans montant" />}<button className="soft quiet" aria-label={`Détail : ${name(r.categoryId)}`} onClick={() => void detail(r.categoryId)}>Détail</button></span></div> })}
        {v.outside.length > 0 && <><h3>Hors budget</h3>{v.outside.map((o) => <div className="bar" key={o.categoryId}><span>{name(o.categoryId)}<b className="error">{format(o.actual, currency)}</b></span></div>)}</>}
        {changes.length > 0 && <details className="more"><summary>Changements en cours de mois ({changes.length})</summary><Changes list={changes} budgetId={b.id} /></details>}</>}
    </Section></>
}

/** Salaires comptés sans confirmation : la date se corrige en un geste. */
function PaydayLine() {
  const { doc, today, show } = useApp(), list = autoPays(doc, today), c = list[0]?.entry.currency
  if (!list.length) return null
  const days = [...new Set(list.map((x) => x.date))], same = list.every((x) => x.entry.currency === c)
  return <section className="card paydayline"><div><b>{list.length > 1 ? 'Salaires comptés' : 'Salaire compté'} automatiquement</b><small>{days.map(showDate).join(', ')}{same && <> · <Secret>{format(sum(list.map((x) => x.entry.amount)), c!)}</Secret></>}</small></div><button className="soft" onClick={() => show(<PaydayForm />)}>Changer la date</button></section>
}
function PaydayForm() {
  const { doc, today } = useApp(), { errors, busy, run } = useSubmit(), [list] = useState(() => autoPays(doc, today)), [dates, setDates] = useState(() => Object.fromEntries(list.map((x) => [x.entry.id, x.date])))
  return <Sheet title="Date de paie réelle" submit="Enregistrer" errors={errors} busy={busy} onSubmit={() => void run((d, c) => list.reduce((a, x) => movePayday(a, x.entry.id, dates[x.entry.id]!, c), d), 'Date de paie enregistrée.')}>
    {list.map((x) => <Text key={x.entry.id} label={x.entry.title} name={x.entry.id} type="date" value={dates[x.entry.id]!} set={(v) => setDates((o) => ({ ...o, [x.entry.id]: v }))} errors={errors} />)}
    <button type="button" className="soft" onClick={() => setDates(Object.fromEntries(list.map((x) => [x.entry.id, lastDay(monthOf(today))])))}>Fin du mois</button>
    <p>Pas encore reçu : mettez la date à venir. Il ne comptera qu’à ce moment, et les mois suivants aussi.</p></Sheet>
}

export function Accounts() {
  const { doc, month, today: now, show } = useApp(), past = month < monthOf(now), today = past ? lastDay(month) : now
  const list = live(doc.accounts).filter((a) => !past || a.openingDate <= today), cons = (l: Account[]) => consolidate(doc, l.map((a) => ({ amount: balance(doc, a, today), currency: a.currency, date: today })), today)
  const groups: [string, Account[]][] = [['Trésorerie', list.filter((a) => LIQUID.includes(a.type) && !a.archived)], ['Épargne', list.filter((a) => isSaving(a) && !a.archived)], ['Non utilisé', list.filter((a) => isUnused(a) && !a.archived)], ['Placements', list.filter((a) => a.type === 'placement' && !a.archived)], ['Archivés', list.filter((a) => a.archived)]]
  return <>
    <div className="toolbar"><EyeButton /><button className="soft" onClick={() => show(<TransferForm />)}><ArrowLeftRight />Virement ou change</button><button className="cta small" onClick={() => show(<AccountForm />)}><Plus />Compte</button></div>
    {past && <p className="asof">Soldes au {showDate(today)}</p>}
    {!past && <PaydayLine />}
    {groups.map(([title, l]) => { const total = cons(l); return l.length ? <Section key={title} title={title} action={<b className="sum"><Secret><Total v={total} /></Secret></b>}><div className="accounts">{l.map((a) => { const Icon = ACCOUNT_ICONS[a.type], b = balance(doc, a, today)
      return <button key={a.id} className="line account" onClick={() => show(<AccountSheet key={a.id} account={a} day={today} />)}><i className="cat" aria-hidden><Icon /></i><span><b>{a.name}</b><small>{isUnused(a) ? 'Budget non utilisé' : ACCOUNT_TYPES[a.type]} · {doc.members.find((m) => m.id === a.ownerId)?.name}</small></span><strong className={b < 0 ? 'error' : ''}><Secret>{format(b, a.currency)}</Secret></strong></button> })}</div></Section> : null })}
    {!list.length && <Section title="Comptes"><Empty>Aucun compte.</Empty></Section>}
    <Reconciliation />
    <RateNote v={groups.map(([, l]) => cons(l))} /></>
}
function AccountSheet({ account, day: today }: { account: Account; day: string }) {
  const { doc, show } = useApp()
  const [n, setN] = useState(30), m = movements(doc, account.id).filter((x) => x.date <= today)
  return <Sheet title={account.name} dirty={false}><p>{isUnused(account) ? 'Budget non utilisé' : ACCOUNT_TYPES[account.type]} · solde calculé au {showDate(today)}</p><div className="withEye"><strong className="big dark"><Secret>{format(balance(doc, account, today), account.currency)}</Secret></strong><EyeButton /></div>
    <span className="actions"><button type="button" className="soft" onClick={() => show(<TransferForm fromId={account.id} />)}>Virement</button><button type="button" className="soft" onClick={() => show(<ReconcileForm account={account} />)}>Rapprocher</button><button type="button" className="soft" onClick={() => show(<AccountForm key={account.id} account={account} />)}>Modifier</button></span>
    <div className="moves">{m.slice(0, n).map((x, i) => <div className="move" key={i}><span>{x.label}<small>{showDate(x.date)}</small></span><b className={x.amount > 0 ? 'green' : ''}>{x.amount > 0 ? <Secret>+ {format(x.amount, account.currency)}</Secret> : format(x.amount, account.currency)}</b></div>)}
      <div className="move"><span>Solde d’ouverture<small>{showDate(account.openingDate)}</small></span><b><Secret>{format(account.opening, account.currency)}</Secret></b></div></div>
    {m.length > n && <button type="button" className="soft wide" onClick={() => setN(n + 100)}>Afficher plus</button>}</Sheet>
}

function Split({ title, by, period }: { title: string; by: 'memberId' | 'nature'; period: string }) {
  const { doc, today } = useApp(), l = useMemo(() => breakdown(doc, period, 'depense', by, today), [doc, period, by, today]), total = sum(l.map((x) => x.value.total))
  const name = (key: string) => doc.members.find((m) => m.id === key)?.name ?? (key === 'fixe' ? 'Fixes' : 'Variables')
  return <Section title={title}>{l.length ? l.map((x) => <div className="bar" key={x.key}><span>{name(x.key)}<b><Total v={x.value} />{total > 0 && x.value.total > 0 && ` · ${Math.round((x.value.total * 100) / total)} %`}</b></span><progress max={total || 1} value={Math.max(0, x.value.total)} aria-label={name(x.key)} /></div>) : <Empty>Rien sur cette période.</Empty>}</Section>
}

export function Reports() {
  const { doc, month, today, setMonth, filters } = useApp(), [mode, setMode] = useState<'' | 'rapport' | 'comparer'>(filters.text === 'rapport' ? 'rapport' : '')
  const [year, setYear] = useState(false), [chosen, setCat] = useState(''), y = month.slice(0, 4)
  // Par défaut, la catégorie active la plus utilisée ; sans opération, la première de la liste.
  const usual = useMemo(() => { const n = new Map<string, number>(); for (const e of live(doc.entries)) n.set(e.categoryId, (n.get(e.categoryId) ?? 0) + 1); return live(doc.categories).filter((c) => c.kind === 'depense' && !c.archived).sort((a, b) => (n.get(b.id) ?? 0) - (n.get(a.id) ?? 0))[0]?.id ?? '' }, [doc]), cat = chosen || usual
  const period = year ? y : month, before = year ? undefined : addMonths(month, -1), rows = useMemo(() => yearRows(doc, y, today), [doc, y, today])
  const last = year && y < today.slice(0, 4) ? y + '-12' : month, trackOf = (m: string) => live(doc.entries).filter((e) => (e.categoryId === cat || doc.categories.find((c) => c.id === e.categoryId)?.parentId === cat) && monthOf(e.date) === m)
  const track = Array.from({ length: 12 }, (_, i) => addMonths(last, -i)).map((m) => ({ m, list: trackOf(m) })).filter((x) => x.list.length)
  const bars = rows.slice(0, 12).map((r) => ({ month: r.label, received: r.received.total, spent: r.spent.total }))
  const tabs = <div className="switcher" role="group" aria-label="Période"><button aria-pressed={!mode && !year} onClick={() => { setMode(''); setYear(false) }}>{showMonth(month)}</button><button aria-pressed={!mode && year} onClick={() => { setMode(''); setYear(true) }}>Année {y}</button><button aria-pressed={mode === 'rapport'} onClick={() => setMode('rapport')}>Rapport</button><button aria-pressed={mode === 'comparer'} onClick={() => setMode('comparer')}>Comparer</button></div>
  if (mode) return <>{tabs}{mode === 'rapport' ? <ReportScreen /> : <CompareScreen />}</>
  return <>
    {tabs}
    <Section title={`Entrées et sorties ${y}`}><Veil><FlowBars rows={bars} currency={doc.settings.displayCurrency} selected={month} onPick={(m) => { setMonth(m); setYear(false) }} /></Veil></Section>
    <div className="cols"><Section title="Dépenses par catégorie"><Ranking kind="depense" period={period} before={before} /></Section><Section title="Revenus par source"><Ranking kind="revenu" period={period} before={before} /></Section><Split title="Fixes et variables" by="nature" period={period} /><Split title="Dépenses par personne" by="memberId" period={period} /></div>
    <Section title="Suivre un poste"><Pick label="Catégorie" name="track" value={cat} set={setCat} options={categoryOptions(doc, 'depense', cat)} />
      {track.length ? <Scroll label="Montants du poste par mois"><table><thead><tr><th>Mois</th><th>Factures</th><th>Montants</th></tr></thead><tbody>{track.map(({ m, list }) => <tr key={m}><td>{showMonth(m)}</td><td>{list.length}</td><td>{CURRENCIES.map((c) => { const s = sum(list.filter((e) => e.currency === c).map((e) => e.amount)); return s ? <span className="nb" key={c}>{format(s, c)} </span> : null })}</td></tr>)}</tbody></table></Scroll> : <Empty>Aucune facture sur les douze derniers mois.</Empty>}</Section>
    <Section title={'Tableau ' + y} action={<span className="actions"><EyeButton /><button className="soft" onClick={() => window.print()}>Imprimer ou PDF</button></span>}><Scroll label={`Tableau de l’année ${y}`}><table><thead><tr><th>Mois</th><th>Encaissé</th><th>Payé</th><th>Écart</th><th>Épargné</th></tr></thead><tbody>{rows.map((r) => <tr key={r.label}><td>{r.label.length === 4 ? 'Total' : showMonth(r.label)}</td><td><Secret><Total v={r.received} /></Secret></td><td><Total v={r.spent} /></td><td><Secret><Total v={r.net} /></Secret></td><td><Secret><Total v={r.saved} /></Secret></td></tr>)}</tbody></table></Scroll></Section>
    <RateNote v={rows.flatMap((r) => [r.received, r.spent])} /></>
}
