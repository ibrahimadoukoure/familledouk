/** « Épargne » : ce qui est mis de côté, d'où cela vient, et le geste pour l'alimenter. */
import { useMemo, useRef, useState } from 'react'
import { Archive, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, PiggyBank, Scale, Undo2 } from 'lucide-react'
import { format, parseAmount } from '../domain/money'
import { addMonths, monthOf, showDate, showMonth } from '../domain/dates'
import { balance, live } from '../domain/engine'
import { isUnused, LIQUID } from '../domain/defaults'
import { awaitingClosure } from '../domain/pots'
import { cancelFeed, feedSavings, pocketsOf, salarySources, savingsView, spendable, unusedHeld, type MoveKind, type SavingsMove } from '../domain/savings'
import { InvalidError } from '../domain/commands'
import type { Errors } from '../domain/types'
import { ask } from './ask'
import { Columns, Grid, TipLine } from './explorer'
import { GoalForm, TransferForm } from './forms'
import { Amount, Pick, Sheet, Text, useSubmit } from './kit'
import { Empty, RateNote, Section } from './parts'
import { GoalLine } from './projects'
import { EyeButton, Secret, Veil } from './secret'
import { Total, useApp } from './state'
import { SavingMonth, UsesSection } from './uses'

const FREE = 'compte:'
export function FeedSheet() {
  const { doc, today, hidden, mutate } = useApp(), { errors, setErrors, busy, run } = useSubmit()
  // Une seule marque par ouverture : deux appuis, ou une réponse perdue puis renvoyée, donnent un seul versement.
  const op = useRef(crypto.randomUUID()).current
  const salaries = salarySources(doc, today).filter((s) => s.left > 0).slice(0, 6), accounts = live(doc.accounts).filter((a) => LIQUID.includes(a.type) && !a.archived)
  const [source, setSource] = useState(salaries.find((s) => s.entry.memberId === 'mem-1')?.id ?? salaries[0]?.id ?? (accounts[0] ? FREE + accounts[0].id : ''))
  const salary = salaries.find((s) => s.id === source), from = accounts.find((a) => a.id === (salary?.accountId ?? source.slice(FREE.length))), currency = from?.currency ?? 'XOF'
  const pockets = pocketsOf(doc).filter((a) => a.currency === currency)
  const [chosen, setChosen] = useState(''), toId = pockets.some((a) => a.id === chosen) ? chosen : chosen === 'nouveau' ? '' : pockets.find((a) => !live(doc.goals).some((g) => g.accountId === a.id))?.id ?? pockets[0]?.id ?? ''
  const [partial, setPartial] = useState(!salary), [text, setText] = useState(''), [date, setDate] = useState(today), [note, setNote] = useState(''), [check, setCheck] = useState(false)
  const most = salary ? salary.left : from ? spendable(doc, from.id, today, today) : 0, free = partial || !salary, amount = free ? parseAmount(text, currency) : most
  const f = (n: number) => format(n, currency), nameTo = pockets.find((a) => a.id === toId)?.name ?? 'Épargne du foyer'
  const order = { op, salaryId: salary?.id ?? null, fromId: from?.id ?? '', toId, amount: amount ?? 0, date, note }
  if (!from) return <Sheet title="Alimenter mon épargne" dirty={false}><p>Aucun compte courant n’est ouvert.</p></Sheet>
  const next = () => {
    const e: Errors = {}
    if (free && (amount === null || !text.trim())) e.amount = 'Montant illisible.'
    else try { feedSavings(doc, order, { today, now: new Date().toISOString() }) } catch (x) { if (!(x instanceof InvalidError)) throw x; Object.assign(e, x.errors) }
    setErrors(e); setCheck(!Object.keys(e).length)
  }
  const send = () => void run((d, c) => feedSavings(d, order, c), 'Versé à l’épargne.', undefined,
    () => void mutate((d, c) => { const t = d.transfers.find((x) => !x.deletedAt && (x.id === 'epv-' + op || x.id === 'ep-' + salary?.id)); return t ? cancelFeed(d, t.id, c) : d }, 'Versement annulé.'))
  if (check) return <Sheet key="verifier" title="Vérifier" submit="Confirmer le versement" busy={busy} errors={errors} onSubmit={send} extra={<button type="button" className="soft" disabled={busy} onClick={() => { setCheck(false); setErrors({}) }}>Modifier</button>}>
    <div className="confirm"><i aria-hidden><PiggyBank /></i><strong><Secret>{f(amount!)}</Secret></strong><EyeButton /></div>
    <dl className="recap"><div><dt>De</dt><dd>{salary ? `${salary.entry.title}, ${from.name}` : from.name}</dd></div><div><dt>Vers</dt><dd>{nameTo}</dd></div><div><dt>Date</dt><dd>{showDate(date)}</dd></div>{note.trim() && <div><dt>Note</dt><dd>{note.trim()}</dd></div>}</dl></Sheet>
  return <Sheet key="saisir" title="Alimenter mon épargne" submit="Continuer" errors={errors} onSubmit={next}>
    <Pick label="D’où vient l’argent" name="salary" value={source} set={(v) => { setSource(v); setPartial(v.startsWith(FREE)); setText(''); setErrors({}) }} errors={errors} options={<>
      {salaries.length > 0 && <optgroup label="Salaire reçu">{salaries.map((s) => <option key={s.id} value={s.id}>{s.entry.title}, {showMonth(monthOf(s.date)).toLowerCase()}{s.moved ? ' (reste)' : ''}</option>)}</optgroup>}
      <optgroup label="Montant libre">{accounts.map((a) => <option key={a.id} value={FREE + a.id}>{a.name}</option>)}</optgroup></>} />
    {salary && <fieldset><legend>Montant</legend><div className="choice two-choice">
      <label><input type="radio" name="part" checked={!partial} onChange={() => { setPartial(false); setErrors({}) }} /><span><b>{salary.moved || salary.left < salary.amount ? 'Tout le reste' : 'Tout le salaire'}</b><small><Secret>{f(most)}</Secret></small></span></label>
      <label><input type="radio" name="part" checked={partial} onChange={() => setPartial(true)} /><span><b>Une partie</b><small>Au choix</small></span></label></div></fieldset>}
    {free && <Amount label="Montant à verser" name="amount" currency={currency} value={text} set={setText} errors={errors} hint={hidden ? undefined : `Disponible : ${f(most)}`} />}
    {!free && errors.amount && <p role="alert" className="error">{errors.amount}</p>}
    <Pick label="Vers" name="toId" value={toId || 'nouveau'} set={setChosen} errors={errors} options={<>{pockets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}{currency === 'XOF' && !pockets.some((a) => a.id === 'acc-epargne') && <option value="nouveau">Nouvelle épargne du foyer</option>}</>} />
    <div className="two"><Text label="Date" name="date" type="date" value={date} set={setDate} errors={errors} /><Text label="Note" name="note" value={note} set={setNote} /></div>
  </Sheet>
}

/** L'argent prévu et non utilisé, à côté de l'épargne et jamais dedans. */
function UnusedCard() {
  const { doc, today, show, setMonth, go } = useApp(), a = live(doc.accounts).find(isUnused), last = addMonths(monthOf(today), -1), waiting = awaitingClosure(doc, last, today), has = !!a && balance(doc, a, today) > 0, pocket = pocketsOf(doc).find((p) => p.currency === a?.currency)
  return <section className="card unusedcard" aria-label="Non utilisé"><div className="sub"><h2>Non utilisé</h2><strong><Secret><Total v={unusedHeld(doc, today)} /></Secret></strong></div>
    <small>Cagnotte : budget prévu, pas dépensé. Hors épargne.</small>
    {waiting > 0 && <button className="line" onClick={() => { setMonth(last); go('simple'); setTimeout(() => document.getElementById('non-utilise')?.scrollIntoView(), 60) }}><i className="cat gold" aria-hidden><Archive /></i><span><b>{showMonth(last)}</b><small>À mettre à part</small></span><strong><Secret>{format(waiting, 'XOF')}</Secret></strong></button>}
    {has && <span className="actions"><button className="soft" onClick={() => show(<TransferForm key="utiliser" fromId={a.id} />)}>Utiliser</button>{pocket && <button className="soft" onClick={() => show(<TransferForm key="verser" fromId={a.id} toId={pocket.id} />)}>Mettre à l’épargne</button>}</span>}</section>
}

const ICON: Record<MoveKind, typeof ArrowDownLeft> = { versement: ArrowDownLeft, retrait: ArrowUpRight, interne: ArrowLeftRight, ajustement: Scale }
const LABELS: Record<MoveKind, string> = { versement: 'Versement', retrait: 'Retrait', interne: 'Entre épargnes', ajustement: 'Ajustement' }
export function Savings() {
  const { doc, today, month, show, go, mutate } = useApp()
  const v = useMemo(() => savingsView(doc, month, today), [doc, month, today]), goals = live(doc.goals).filter((g) => !g.archived)
  const [size, setSize] = useState(12), [kind, setKind] = useState<'tout' | 'versement' | 'retrait'>('tout'), [table, setTable] = useState(false), [picked, setPicked] = useState(month)
  const c = doc.settings.displayCurrency, f = (n: number) => format(n, c), moves = v.moves.filter((m) => kind === 'tout' || m.kind === kind), at = v.months.find((m) => m.month === picked) ?? v.months.at(-1)!
  const cancel = async (m: SavingsMove) => { if (await ask('Annuler ce versement ? L’argent revient sur le compte d’origine.', 'Annuler le versement', true)) void mutate((d, k) => cancelFeed(d, m.transfer!.id, k), 'Versement annulé.') }
  const used = v.months.filter((m) => m.in || m.out || m.total)
  return <>
    <section className="purse"><div className="pursetop"><span>Total épargné</span><EyeButton /></div><strong className="big"><Secret><Total v={v.total} /></Secret></strong>
      <div className="purseacts"><button className="cta gold" onClick={() => show(<FeedSheet />)}><PiggyBank />Alimenter mon épargne</button><button className="ghost" disabled={!v.pockets.some((p) => p.balance > 0)} onClick={() => show(<TransferForm key="retrait" fromId={v.pockets.find((p) => p.balance > 0)?.account.id} />)}>Retirer</button></div></section>
    <UnusedCard />
    <div className="stats"><div><small>Versé en {showMonth(month).split(' ')[0]!.toLowerCase()}</small><b><Secret><Total v={v.monthIn} /></Secret></b></div><div><small>Versé en tout</small><b><Secret><Total v={v.allIn} /></Secret></b></div><div><small>Retiré en tout</small><b><Secret><Total v={v.allOut} /></Secret></b></div></div>
    <RateNote v={[v.total, v.allIn, v.allOut]} />
    <SavingMonth />
    <UsesSection />
    <UsesSection unused />
    {v.pockets.length > 0 && <Section title="Disponible par épargne">{v.pockets.map(({ account: a, balance: b }) => <button className="line" key={a.id} onClick={() => show(<TransferForm key={a.id} toId={a.id} />)}><i className="cat" aria-hidden><PiggyBank /></i><span><b>{a.name}</b></span><strong><Secret>{format(b, a.currency)}</Secret></strong></button>)}</Section>}
    <Section title="Objectifs" action={<span className="actions"><button className="soft" onClick={() => go('projets')}>Gérer</button><button className="soft" onClick={() => show(<GoalForm key="g" kind="projet" />)}>Ajouter</button></span>}>
      {goals.length ? <div className="goals">{goals.map((g) => <GoalLine key={g.id} g={g} />)}</div> : <Empty>Aucun objectif.</Empty>}</Section>
    {used.length > 0 && <Section title="Évolution" action={<span className="mini"><button aria-pressed={!table} onClick={() => setTable(false)}>Graphique</button><button aria-pressed={table} onClick={() => setTable(true)}>Tableau</button></span>}><Veil>
      {table ? <Grid head={['Mois', 'Versé', 'Retiré', 'Total']} rows={v.months.map((m) => [showMonth(m.month), f(m.in), f(m.out), f(m.total)])} />
        : <><Columns c={c} selected={at.month} onPick={setPicked} cols={v.months.slice(-6).map((m) => ({ month: m.month, bars: [{ value: m.in, className: 'bar-in' }, { value: m.out, className: 'bar-out' }], label: `${showMonth(m.month)} : versé ${f(m.in)}, retiré ${f(m.out)}, total ${f(m.total)}`, tip: <><TipLine k="in" l="Versé" v={f(m.in)} /><TipLine k="out" l="Retiré" v={f(m.out)} /><TipLine l="Total" v={f(m.total)} /></> }))} />
          <p className="legend"><span><i className="key in" />Versé</span><span><i className="key out" />Retiré</span></p><div className="facts"><div><span>{showMonth(at.month)}</span><b>{f(at.in - at.out)}</b><small>Net du mois</small></div><div><span>Total à la fin du mois</span><b>{f(at.total)}</b></div></div></>}</Veil></Section>}
    <Section title="Mouvements" action={<span className="mini" role="group" aria-label="Filtrer">{([['tout', 'Tout'], ['versement', 'Versements'], ['retrait', 'Retraits']] as const).map(([k, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}</span>}>
      {moves.slice(0, size).map((m) => { const Icon = ICON[m.kind], line = <><i className={'cat ' + (m.kind === 'versement' ? 'in' : '')} aria-hidden><Icon /></i><span><b>{LABELS[m.kind]}</b><small>{showDate(m.date)} · {m.label}{m.kind !== 'interne' && ` · ${m.pocket}`}{m.note && ` · ${m.note}`}</small></span><strong className={m.kind === 'versement' ? 'green' : ''}><Secret>{m.kind === 'retrait' ? '− ' : m.kind === 'versement' ? '+ ' : ''}{format(m.amount, m.currency)}</Secret></strong></>
        return m.transfer ? <div className="bill" key={m.key}><button className="line" onClick={() => show(<TransferForm key={m.transfer!.id} transfer={m.transfer!} />)}>{line}</button>{m.kind === 'versement' && <button className="icon" aria-label={`Annuler le versement du ${showDate(m.date)}`} title="Annuler" onClick={() => void cancel(m)}><Undo2 /></button>}</div> : <div className="line" key={m.key}>{line}</div> })}
      {!moves.length && <Empty>Aucun mouvement.</Empty>}
      {moves.length > size && <button className="soft wide" onClick={() => setSize(size + 40)}>Afficher plus</button>}</Section></>
}
