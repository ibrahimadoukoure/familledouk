/** Retraits d'épargne : pourquoi, pour quoi, et ce qu'il reste à reconstituer. Objectif d'épargne du mois. */
import { useMemo, useRef, useState } from 'react'
import { ArrowUpRight, RotateCcw } from 'lucide-react'
import { format, parseAmount, toInput, type Currency } from '../domain/money'
import { showDate, showMonth, type Month } from '../domain/dates'
import { balance, live } from '../domain/engine'
import { CAGNOTTE, LIQUID } from '../domain/defaults'
import { InvalidError } from '../domain/commands'
import { rebuildSavings, savingPlan, savingsMonth, setSavingPlan, withdrawals, type Withdrawal } from '../domain/withdrawals'
import type { Errors, SavingUse } from '../domain/types'
import { EntryForm, TransferForm } from './forms'
import { Amount, categoryOptions, Check, Pick, Sheet, Text, useSubmit } from './kit'
import { Empty, Section } from './parts'
import { Secret } from './secret'
import { useApp } from './state'

export interface Use { reason: string; categoryId: string; destination: string; rebuild: boolean; rebuildBy: string }
export const useOf = (u?: SavingUse, categoryId = ''): Use => ({ reason: u?.reason ?? '', categoryId: u?.categoryId ?? categoryId, destination: u?.destination ?? '', rebuild: u?.rebuild ?? false, rebuildBy: u?.rebuildBy ?? '' })
/** Précisions obligatoires de tout argent qui sort d'une épargne. */
export function UseFields({ value, set, errors, accountId, amount, date, category = true }: { value: Use; set: (u: Use) => void; errors?: Errors; accountId: string; amount: number | null; date: string; category?: boolean }) {
  const { doc } = useApp(), a = doc.accounts.find((x) => x.id === accountId), put = (k: keyof Use) => (v: string | boolean) => set({ ...value, [k]: v }), before = a ? balance(doc, a, date) : 0
  return <fieldset className="usebox"><legend>{accountId === CAGNOTTE ? 'Argent non utilisé' : 'Retrait d’épargne'}</legend>
    <Text label="Motif précis" name="reason" value={value.reason} set={put('reason')} errors={errors} />
    {category && <Pick label="Catégorie de la dépense" name="categoryId" value={value.categoryId} set={put('categoryId')} errors={errors} empty="Choisir" options={categoryOptions(doc, 'depense', value.categoryId)} />}
    <Text label="Où va cet argent" name="destination" value={value.destination} set={put('destination')} errors={errors} />
    {a && amount !== null && amount > 0 && <p className="note">« {a.name} » : <Secret>{format(before, a.currency)}</Secret> avant, <b className={before - amount < 0 ? 'error' : ''}><Secret>{format(before - amount, a.currency)}</Secret></b> après.</p>}
    <Check label="À reconstituer" value={value.rebuild} set={put('rebuild')} />
    {value.rebuild && <Text label="Reconstituer avant le" name="rebuildBy" type="date" value={value.rebuildBy} set={put('rebuildBy')} errors={errors} />}
  </fieldset>
}

export function RebuildForm({ w }: { w: Withdrawal }) {
  const { doc, today } = useApp(), { errors, busy, run } = useSubmit(), op = useRef(crypto.randomUUID()).current
  const accounts = live(doc.accounts).filter((a) => LIQUID.includes(a.type) && !a.archived && a.currency === w.currency)
  const [fromId, setFrom] = useState(accounts[0]?.id ?? ''), [text, setText] = useState(toInput(w.toRebuild, w.currency)), [date, setDate] = useState(today)
  return <Sheet title={w.unused ? 'Remettre à part' : 'Reconstituer mon épargne'} submit="Verser" errors={errors} busy={busy} onSubmit={() => void run((d, c) => { const n = parseAmount(text, w.currency); if (n === null) throw new InvalidError({ amount: 'Montant illisible.' }); return rebuildSavings(d, { op, withdrawalId: w.id, fromId, amount: n, date }, c) }, w.unused ? 'Argent remis à part.' : 'Épargne reconstituée.')}>
    <p>Retrait du {showDate(w.date)}{w.reason && ` : ${w.reason}`}. Reste à reconstituer <b><Secret>{format(w.toRebuild, w.currency)}</Secret></b>.</p>
    <Amount label="Montant" name="amount" currency={w.currency} value={text} set={setText} errors={errors} />
    <Pick label="Depuis" name="fromId" value={fromId} set={setFrom} errors={errors} empty={accounts.length ? undefined : 'Aucun compte'} options={accounts.map((a): [string, string] => [a.id, a.name])} />
    <Text label="Date" name="date" type="date" value={date} set={setDate} errors={errors} /></Sheet>
}

export function SavingPlanForm({ month }: { month: Month }) {
  const { doc } = useApp(), { errors, busy, run } = useSubmit(), c = doc.settings.displayCurrency, now = savingPlan(doc, month)
  const [goal, setGoal] = useState(now ? toInput(now.goal, c) : ''), [planned, setPlanned] = useState(now ? toInput(now.planned, c) : '')
  return <Sheet title={`Objectif de ${showMonth(month).toLowerCase()}`} submit="Enregistrer" errors={errors} busy={busy} onSubmit={() => void run((d, k) => {
    const g = parseAmount(goal, c), p = planned.trim() ? parseAmount(planned, c) : g, e: Errors = {}
    if (g === null || g < 0) e.goal = 'Montant illisible.'
    if (p === null || p < 0) e.planned = 'Montant illisible.'
    if (Object.keys(e).length) throw new InvalidError(e)
    return setSavingPlan(d, month, { goal: g!, planned: p! }, k)
  }, 'Objectif enregistré.')}>
    <Amount label="Objectif d’épargne du mois" name="goal" currency={c} value={goal} set={setGoal} errors={errors} />
    <Amount label="Versement prévu" name="planned" currency={c} value={planned} set={setPlanned} errors={errors} hint="Vide : égal à l’objectif." />
    <p>Repris les mois suivants, jusqu’au prochain changement.</p></Sheet>
}

/** Épargne du mois : objectif, prévu, versé, retiré, net et cumul, sans jamais les confondre. */
export function SavingMonth() {
  const { doc, month, today, show } = useApp(), s = useMemo(() => savingsMonth(doc, month, today), [doc, month, today]), f = (n: number) => format(n, s.currency), share = s.rate === null ? 0 : Math.max(0, Math.min(100, s.rate))
  const row = (l: string, n: number | null, o: { end?: boolean; red?: boolean; none?: string } = {}) => <li className={(o.end ? 'end' : '') + (o.red ? ' over' : '')}><span>{l}</span><b>{n === null ? o.none ?? 'À définir' : <Secret>{f(n)}</Secret>}</b></li>
  return <Section title={`Épargne de ${showMonth(month).toLowerCase()}`} className="dkbalance" action={<button className="soft" onClick={() => show(<SavingPlanForm month={month} />)}>{s.goal === null ? 'Fixer un objectif' : 'Objectif'}</button>}>
    {s.goal !== null && s.goal > 0 && <div className="bar main"><div className="meter" role="img" aria-label="Part de l’objectif atteinte"><i style={{ width: share + '%' }} /></div><small><Secret>{`${String(s.rate).replace('.', ',')} % de l’objectif`}{s.left > 0 ? `, il manque ${f(s.left)}` : ', objectif atteint'}</Secret></small></div>}
    <ul>{row('Objectif du mois', s.goal)}{row('Versement prévu', s.planned)}{row('Épargne au début du mois', s.opening)}{row('Versé', s.deposits)}{s.rebuilt > 0 && row('dont reconstitutions', s.rebuilt)}{row('Retiré', -s.withdrawn)}{row('Épargne nette du mois', s.net, { end: true, red: s.net < 0 })}{s.other !== 0 && row('Ouvertures et ajustements', s.other)}{row('Épargne à la fin du mois', s.closing, { end: true })}{s.spent > 0 && row('Dépenses payées par l’épargne', s.spent)}{s.toRebuild > 0 && row('À reconstituer', s.toRebuild, { red: true })}{row(`Progression depuis janvier ${month.slice(0, 4)}`, s.year)}</ul></Section>
}

export function UsesSection({ unused = false }: { unused?: boolean }) {
  const { doc, show } = useApp(), list = useMemo(() => withdrawals(doc).filter((w) => w.unused === unused), [doc, unused]), [size, setSize] = useState(6), cat = (id: string) => doc.categories.find((c) => c.id === id)?.name
  const f = (n: number, c: Currency) => format(n, c)
  if (unused && !list.length) return null
  return <Section title={unused ? 'Utilisations du non utilisé' : 'Utilisations de l’épargne'}>{list.slice(0, size).map((w) => <div className="usecard" key={w.id + w.pocketId}>
    <button className="line" onClick={() => show(w.transfer ? <TransferForm key={w.id} transfer={w.transfer} /> : <EntryForm key={w.id} kind="depense" entry={w.entry!} />)}><i className="cat" aria-hidden><ArrowUpRight /></i><span><b>{w.reason || 'Motif à préciser'}</b><small>{[showDate(w.date), w.pocket, cat(w.categoryId), w.destination && `vers ${w.destination}`].filter(Boolean).join(' · ')}</small></span><strong><Secret>− {f(w.amount, w.currency)}</Secret>{!w.justified && <em className="tag late">À justifier</em>}</strong></button>
    <p><Secret>Avant {f(w.before, w.currency)}, après {f(w.after, w.currency)}.{w.unspent !== null && w.transfer ? ` Dépensé ${f(w.spent, w.currency)}${w.unspent ? `, encore disponible ${f(w.unspent, w.currency)}` : ''}.` : ''}{w.rebuild ? w.toRebuild ? ` À reconstituer ${f(w.toRebuild, w.currency)}${w.rebuildBy ? ` avant le ${showDate(w.rebuildBy)}` : ''}.` : ' Reconstitué.' : ''}</Secret></p>
    {(w.toRebuild > 0 || (w.transfer && !w.expenses.length)) && <span className="actions">{w.toRebuild > 0 && <button className="soft" onClick={() => show(<RebuildForm w={w} />)}><RotateCcw />Reconstituer</button>}{w.transfer && !w.expenses.length && <button className="soft quiet" onClick={() => show(<EntryForm key={'u' + w.id} kind="depense" preset={{ categoryId: w.categoryId, accountId: w.transfer!.toId, withdrawalId: w.id, title: w.reason, beneficiary: w.destination }} />)}>Noter la dépense</button>}</span>}</div>)}
    {!list.length && <Empty>Aucun retrait.</Empty>}{list.length > size && <button className="soft wide" onClick={() => setSize(size + 20)}>Afficher plus</button>}</Section>
}
