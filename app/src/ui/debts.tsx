/** Dettes, prêts accordés et tontines, avec le patrimoine net du foyer. */
import { useMemo, useRef, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, HandCoins, Plus, Undo2 } from 'lucide-react'
import { format, LABEL, parseAmount, toInput, type Currency } from '../domain/money'
import { daysBetween, showDate } from '../domain/dates'
import { isSettled, movedTotal, moveDebt, moveName, nextOf, owedOn, potOf, undoMove, usualWay, worth } from '../domain/debts'
import { LIQUID, METHODS } from '../domain/defaults'
import { live } from '../domain/engine'
import { netWorth } from '../domain/networth'
import { InvalidError, save } from '../domain/commands'
import type { Debt, DebtMove, Errors } from '../domain/types'
import { ask } from './ask'
import { DeleteButton } from './forms'
import { Amount, Check, Choice, History, Pick, Sheet, Text, useSubmit } from './kit'
import { RateNote, Section } from './parts'
import { Ring } from './projects'
import { EyeButton, Secret } from './secret'
import { Total, useApp } from './state'

const KINDS: [Debt['kind'], string][] = [['dette', 'Nous devons'], ['pret', 'On nous doit'], ['tontine', 'Tontine']]
const ACT = { dette: 'Rembourser', pret: 'Encaisser', tontine: 'Cotiser' } as const, BACK = { dette: 'Emprunter encore', pret: 'Prêter encore', tontine: 'Recevoir le pot' } as const

export function DebtForm({ debt, kind: start = 'dette' }: { debt?: Debt; kind?: Debt['kind'] }) {
  const { doc, today } = useApp(), { errors, busy, run } = useSubmit()
  const used = !!debt?.payments.length, home: Currency = debt?.currency ?? (doc.settings.country === 'CA' ? 'CAD' : 'XOF'), text = (n: number | undefined) => (n ? toInput(n, home) : '')
  const [f, setF] = useState({ kind: debt?.kind ?? start, name: debt?.name ?? '', currency: home as string, amount: text(debt?.amount), share: text(debt?.share), every: debt?.every ?? 'mensuel', first: debt?.first ?? today,
    rounds: String(debt?.rounds ?? ''), turn: String(debt?.turn ?? ''), accountId: '', note: debt?.note ?? '', archived: debt?.archived ?? false })
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v })), cur = f.currency as Currency, pool = f.kind === 'tontine'
  const move = useRef(crypto.randomUUID()).current, accounts = live(doc.accounts).filter((a) => !a.archived && LIQUID.includes(a.type) && a.currency === cur)
  const submit = () => run((d, c) => {
    const e: Errors = {}, read = (t: string, k: string) => { if (!t.trim()) return 0; const n = parseAmount(t, cur); if (n === null) e[k] = 'Montant illisible.'; return n ?? 0 }
    const amount = read(f.amount, 'amount'), share = read(f.share, 'share')
    if (Object.keys(e).length) throw new InvalidError(e)
    // L'argent qui bouge aujourd'hui passe par un mouvement ; le reste dû d'avant est un simple point de départ.
    const now = !debt && !pool && f.accountId && amount > 0, line: DebtMove = { id: move, way: f.kind === 'dette' ? 'in' : 'out', date: today, accountId: f.accountId, amount, accountAmount: amount, method: 'Virement' }
    return save(d, 'debts', { ...(debt ? { id: debt.id } : {}), kind: f.kind, name: f.name.trim(), currency: cur, amount: now ? 0 : amount, payments: now ? [line] : debt?.payments ?? [],
      ...(share ? { share, every: f.every as 'hebdo' | 'mensuel', first: f.first } : {}), ...(pool ? { rounds: Number(f.rounds), ...(f.turn.trim() ? { turn: Number(f.turn) } : {}) } : {}), note: f.note.trim(), archived: f.archived }, c)
  }, 'Enregistré.')
  return <Sheet title={debt ? `Modifier : ${debt.name}` : 'Dette, prêt ou tontine'} submit="Enregistrer" errors={errors} busy={busy} onSubmit={submit} danger={debt && <DeleteButton name="debts" id={debt.id} />}>
    {!used && <Choice legend="Type" name="kind" value={f.kind} set={set('kind')} options={KINDS} />}
    <Text label={pool ? 'Nom de la tontine' : f.kind === 'dette' ? 'À qui' : 'Par qui'} name="name" value={f.name} set={set('name')} errors={errors} max={60} />
    {!used && <Choice legend="Devise" name="currency" value={f.currency} set={set('currency')} options={(['XOF', 'CAD'] as const).map((c): [string, string] => [c, LABEL[c]])} />}
    {!pool && <Amount label={used ? 'Reste dû au départ' : 'Reste à rembourser'} name="amount" currency={cur} value={f.amount} set={set('amount')} errors={errors} />}
    {!debt && !pool && accounts.length > 0 && <Pick label={f.kind === 'dette' ? 'Argent reçu aujourd’hui sur' : 'Argent prêté aujourd’hui depuis'} name="accountId" value={f.accountId} set={set('accountId')} errors={errors} empty="Non, c’était avant" options={accounts.map((a): [string, string] => [a.id, a.name])} />}
    {pool && <div className="two"><Text label="Nombre de tours" name="rounds" value={f.rounds} set={set('rounds')} errors={errors} max={3} /><Text label="Notre tour (facultatif)" name="turn" value={f.turn} set={set('turn')} errors={errors} max={3} /></div>}
    <Amount label={pool ? 'Cotisation' : 'Montant par échéance (facultatif)'} name="share" currency={cur} value={f.share} set={set('share')} errors={errors} />
    {(pool || !!f.share.trim()) && <div className="two"><Pick label="Rythme" name="every" value={f.every} set={set('every')} options={[['mensuel', 'Chaque mois'], ['hebdo', 'Chaque semaine']]} /><Text label={used ? 'Première échéance' : 'Prochaine échéance'} name="first" type="date" value={f.first} set={set('first')} errors={errors} /></div>}
    {pool && <Amount label="Déjà cotisé avant" name="amount" currency={cur} value={f.amount} set={set('amount')} errors={errors} />}
    <Text label="Note" name="note" value={f.note} set={set('note')} max={300} />
    {debt && <Check label="Terminée" value={f.archived} set={set('archived')} />}
    {debt && <History items={debt.history} currency={debt.currency} />}
  </Sheet>
}

function MoveForm({ debt: x, way }: { debt: Debt; way: 'in' | 'out' }) {
  const { doc, today } = useApp(), { errors, busy, run } = useSubmit(), id = useRef(crypto.randomUUID()).current
  const usual = way === usualWay(x.kind), due = nextOf(x), pot = potOf(x), c = x.currency, pool = x.kind === 'tontine'
  const accounts = live(doc.accounts).filter((a) => !a.archived && LIQUID.includes(a.type) && a.currency === c)
  const [f, setF] = useState({ amount: usual ? (due ? toInput(due.amount, c) : '') : pot ? toInput(pot.amount, c) : '', interest: '', date: today, accountId: [...x.payments].reverse().find((p) => accounts.some((a) => a.id === p.accountId))?.accountId ?? accounts[0]?.id ?? '', method: x.payments.at(-1)?.method ?? 'Espèces' })
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }))
  return <Sheet title={usual ? ACT[x.kind] : BACK[x.kind]} submit="Enregistrer" errors={errors} busy={busy} onSubmit={() => run((d, k) => {
    const e: Errors = {}, read = (t: string, key: string) => { const n = t.trim() ? parseAmount(t, c) : 0; if (n === null) e[key] = 'Montant illisible.'; return n ?? 0 }
    const amount = read(f.amount, 'paid'), interest = read(f.interest, 'interest')
    if (Object.keys(e).length) throw new InvalidError(e)
    return moveDebt(d, x.id, { id, way, date: f.date, accountId: f.accountId, amount, interest, method: f.method }, k)
  }, usual ? 'Versement enregistré.' : 'Enregistré.')}>
    <p><b>{x.name}</b>{!pool && <> · reste <Secret>{format(owedOn(x), c)}</Secret></>}</p>
    <Amount label={pool ? 'Montant' : 'Capital'} name="paid" currency={c} value={f.amount} set={set('amount')} errors={errors} />
    {!pool && usual && <Amount label="Intérêts ou frais en plus" name="interest" currency={c} value={f.interest} set={set('interest')} errors={errors} />}
    <Pick label="Compte" name="accountId" value={f.accountId} set={set('accountId')} errors={errors} empty={accounts.length ? undefined : `Aucun compte courant en ${LABEL[c]}`} options={accounts.map((a): [string, string] => [a.id, a.name])} />
    <div className="two"><Text label="Date" name="date" type="date" value={f.date} set={set('date')} errors={errors} /><Pick label="Moyen" name="method" value={f.method} set={set('method')} options={METHODS.map((m): [string, string] => [m, m])} /></div>
  </Sheet>
}

function Card({ x }: { x: Debt }) {
  const { today, show, mutate } = useApp(), [open, setOpen] = useState(false), c = x.currency, f = (n: number) => format(n, c), pool = x.kind === 'tontine'
  const next = nextOf(x), pot = potOf(x), done = x.archived || isSettled(x), way = usualWay(x.kind), back = way === 'in' ? 'out' : 'in'
  const paid = movedTotal(x, way), all = pool ? x.share! * x.rounds! : x.amount + movedTotal(x, back), part = all > 0 ? Math.min(100, Math.floor(((pool ? paid + x.amount : paid) * 100) / all)) : 0, value = worth(x)
  const late = next && next.date < today, days = next ? daysBetween(today, next.date) : 0
  const undo = async (p: DebtMove) => { if (await ask(`Annuler « ${moveName(x, p.way)} » du ${showDate(p.date)} ? Le solde du compte est rétabli.`, 'Annuler le mouvement', true)) void mutate((d, k) => undoMove(d, x.id, p.id, k), 'Mouvement annulé.') }
  return <article className="goal"><div className="goalline"><Ring percent={part} /><span><b>{x.name}</b>
    <small>{pool ? <>{value < 0 ? 'Reste à cotiser après le pot ' : 'Notre avoir '}<Secret>{f(Math.abs(value))}</Secret></> : done ? 'Soldé' : <>Reste <Secret>{f(owedOn(x))}</Secret> sur <Secret>{f(all)}</Secret></>}</small>
    {next && <small className={late ? 'error' : ''}>{late ? 'En retard, ' : ''}{showDate(next.date)} · <Secret>{f(next.amount)}</Secret>{!late && days <= 7 ? (days ? ` · dans ${days} jour${days > 1 ? 's' : ''}` : ' · aujourd’hui') : ''}</small>}
    {pot && <small>Notre tour le {showDate(pot.date)} · <Secret>{f(pot.amount)}</Secret></small>}</span></div>
    {done && <em className="tag pill">Terminé</em>}
    <span className="actions">{!done && <button className="cta small" onClick={() => show(<MoveForm key={x.id + way} debt={x} way={way} />)}>{ACT[x.kind]}</button>}
      {!x.archived && (!pool || !movedTotal(x, 'in')) && <button className="soft" onClick={() => show(<MoveForm key={x.id + back} debt={x} way={back} />)}>{BACK[x.kind]}</button>}
      <button className="soft quiet" onClick={() => show(<DebtForm key={x.id} debt={x} />)}>Modifier</button>
      {x.payments.length > 0 && <button className="soft quiet" aria-expanded={open} onClick={() => setOpen(!open)}>Mouvements ({x.payments.length})</button>}</span>
    {open && <div className="moves">{[...x.payments].sort((a, b) => b.date.localeCompare(a.date)).map((p) => { const Icon = p.way === 'in' ? ArrowDownLeft : ArrowUpRight; return <div className="bill" key={p.id}><div className="line"><i className={'cat ' + (p.way === 'in' ? 'in' : '')} aria-hidden><Icon /></i><span><b>{moveName({ ...x, name: '' }, p.way).replace(/ : $/, '')}</b><small>{showDate(p.date)} · {p.method}</small></span><strong><Secret>{f(p.amount)}</Secret></strong></div>
      <button className="icon" aria-label={`Annuler le mouvement du ${showDate(p.date)}`} title="Annuler" onClick={() => void undo(p)}><Undo2 /></button></div> })}</div>}
  </article>
}

export function Debts() {
  const { doc, today, show } = useApp(), v = useMemo(() => netWorth(doc, today), [doc, today])
  const list = live(doc.debts).sort((a, b) => Number(a.archived || isSettled(a)) - Number(b.archived || isSettled(b)) || (nextOf(a)?.date ?? '9').localeCompare(nextOf(b)?.date ?? '9'))
  return <>
    <section className="purse"><div className="pursetop"><span>Patrimoine net</span><EyeButton /></div><strong className="big"><Secret><Total v={v.net} /></Secret></strong>
      <div className="purseacts"><button className="cta gold" onClick={() => show(<DebtForm key="n" />)}><Plus />Nouvelle fiche</button></div></section>
    <div className="stats"><div><small>Sur nos comptes</small><b><Secret><Total v={v.held} /></Secret></b></div><div><small>On nous doit</small><b><Secret><Total v={v.claims} /></Secret></b></div><div><small>Nous devons</small><b><Secret><Total v={v.owed} /></Secret></b></div></div>
    <RateNote v={[v.net, v.held, v.claims, v.owed]} />
    {KINDS.map(([k, title]) => { const l = list.filter((x) => x.kind === k); return l.length ? <Section key={k} title={k === 'tontine' ? 'Tontines' : title} action={<button className="soft" onClick={() => show(<DebtForm key={k} kind={k} />)}><Plus />Ajouter</button>}><div className="goals">{l.map((x) => <Card key={x.id} x={x} />)}</div></Section> : null })}
    {!list.length && <Section title="Dettes et tontines"><div className="calm"><HandCoins /><span>Aucune dette, aucun prêt, aucune tontine.</span></div><span className="actions">{KINDS.map(([k, t]) => <button key={k} className="soft" onClick={() => show(<DebtForm key={k} kind={k} />)}>{t}</button>)}</span></Section>}
  </>
}
