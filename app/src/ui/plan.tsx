/** Montant prévu d'un poste, changé à l'endroit où il est écrit : ce mois et les suivants. */
import { useRef, useState } from 'react'
import { format, LABEL, parseAmount, toInput } from '../domain/money'
import { monthOf, showMonth, type Month } from '../domain/dates'
import { changePlan, planOf } from '../domain/plan'
import type { QuickLine } from '../domain/quick'
import { InvalidError } from '../domain/commands'
import { AmountInput } from './amount'
import { ReasonAsk } from './ticks'
import { findBudget } from '../domain/budget'
import { SaveBar } from './savebar'
import { SalaryForm } from './setup'
import { Amount, Sheet, Text, useSubmit } from './kit'
import { useApp } from './state'

/** « Prévu 45 000 FCFA » : on touche, on tape, on valide. Un poste à plusieurs charges, ou un salaire, ouvre sa fiche. */
export function PlanInline({ line, month, editable, opening }: { line: QuickLine; month: Month; editable: boolean; opening: () => void }) {
  const { doc, today, show, mutate, toast } = useApp(), currency = doc.settings.displayCurrency, f = (n: number) => format(n, currency)
  const [text, setText] = useState<string | null>(null), [asked, setAsked] = useState<{ budgetId: string; ids: string[] } | null>(null), busy = useRef(false)
  if (!editable) return <span className="dkplan">Prévu {f(line.planned)}</span>
  const later = asked && <ReasonAsk ids={asked.ids} budgetId={asked.budgetId} done={() => setAsked(null)} />
  if (text === null) return <>{later}<button type="button" className="dkplan" aria-label={`Montant prévu : ${line.name}, ${f(line.planned)}`} onClick={() => {
    if (line.kind === 'revenu') show(<SalaryForm />); else if (planOf(doc, line, today).length > 1) show(<PlanForm line={line} month={month} />); else { opening(); busy.current = false; setText(toInput(line.planned, currency)) } }}>Prévu <b>{f(line.planned)}</b></button></>
  const save = async () => {
    if (busy.current) return
    const n = parseAmount(text, currency), was = line.planned
    if (n === was || !text.trim()) return setText(null)
    if (!n || n < 0) { toast('Montant prévu illisible. Il reste à ' + f(was) + '.'); return setText(null) }
    busy.current = true
    let found: { budgetId: string; ids: string[] } | null = null
    const set = (from: number, to: number) => mutate((d, c) => {
      const next = changePlan(d, planOf(d, { ...line, planned: from }, c.today).map((r) => ({ ...r, amount: to })), month, to === n ? c : { ...c, reason: 'Changement annulé' }), b = findBudget(next, month, currency), fresh = (b?.changes ?? []).filter((x) => x.at === c.now && !x.reason).map((x) => x.id)
      found = b && fresh.length ? { budgetId: b.id, ids: fresh } : null
      return next
    }, `${line.name} : prévu ${f(to)}.`, undefined, to === n ? () => { setAsked(null); void set(n, was) } : undefined)
    const e = await set(was, n)
    if (!e) setAsked(found)
    busy.current = false
    if (e) toast(Object.values(e)[0]!)
    setText(null)
  }
  // Toucher ailleurs enregistre aussi : le clavier d'un téléphone n'a pas toujours de touche « Entrée ». Le message permet d'annuler.
  return <span className="dkplan open">Prévu <AmountInput autoFocus aria-label={`Montant prévu en ${LABEL[currency]} : ${line.name}`} currency={currency} value={text} set={setText} onFocus={(e) => e.currentTarget.select()} onBlur={() => void save()}
    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save() } if (e.key === 'Escape') { busy.current = true; setText(null) } }} /><SaveBar now><button type="button" className="cta" onClick={() => void save()}>Enregistrer</button></SaveBar></span>
}

export function PlanForm({ line, month }: { line: QuickLine; month: Month }) {
  const { doc, today } = useApp(), { errors, busy, run } = useSubmit(), currency = doc.settings.displayCurrency
  const [why, setWhy] = useState(''), started = month === monthOf(today), [rows] = useState(() => planOf(doc, line, today)), [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.key, toInput(r.amount, currency)])))
  return <Sheet title={`Montant prévu : ${line.name}`} submit="Enregistrer" errors={errors} busy={busy} onSubmit={() => run((d, c) => {
    const bad: Record<string, string> = {}, next = rows.map((r) => { const n = parseAmount(text[r.key]!, currency); if (!n || n < 0) bad[r.key] = 'Montant illisible.'; return { ...r, amount: n ?? 0 } })
    if (started && !why.trim() && next.some((r) => r.amount !== r.current)) bad.why = 'Indiquez pourquoi le budget change en cours de mois.'
    if (Object.keys(bad).length) throw new InvalidError(bad)
    return changePlan(d, next, month, { ...c, reason: why })
  }, `${line.name} : nouveau montant prévu enregistré.`)}>
    {rows.map((r) => <Amount key={r.key} label={rows.length > 1 && r.kind === 'poste' ? `Total prévu, ${r.name}` : r.name} name={r.key} currency={currency} value={text[r.key]!} set={(v) => setText({ ...text, [r.key]: v })} errors={errors} />)}
    {started && <Text label="Motif du changement" name="why" value={why} set={setWhy} errors={errors} />}
    <p>À partir de {showMonth(month).toLowerCase()}.</p></Sheet>
}
