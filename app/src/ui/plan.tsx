/** Montant prévu d'un poste : une case, ce mois et les suivants. */
import { useState } from 'react'
import { parseAmount, toInput } from '../domain/money'
import { showMonth, type Month } from '../domain/dates'
import { changePlan, planOf } from '../domain/plan'
import type { QuickLine } from '../domain/quick'
import { InvalidError } from '../domain/commands'
import { Amount, Sheet, useSubmit } from './kit'
import { useApp } from './state'

export function PlanForm({ line, month }: { line: QuickLine; month: Month }) {
  const { doc, today } = useApp(), { errors, busy, run } = useSubmit(), currency = doc.settings.displayCurrency
  const [rows] = useState(() => planOf(doc, line, today)), [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.key, toInput(r.amount, currency)])))
  return <Sheet title={`Montant prévu : ${line.name}`} submit="Enregistrer" errors={errors} busy={busy} onSubmit={() => run((d, c) => {
    const bad: Record<string, string> = {}, next = rows.map((r) => { const n = parseAmount(text[r.key]!, currency); if (!n || n < 0) bad[r.key] = 'Montant illisible.'; return { ...r, amount: n ?? 0 } })
    if (Object.keys(bad).length) throw new InvalidError(bad)
    return changePlan(d, next, month, c)
  }, `${line.name} : nouveau montant prévu enregistré.`)}>
    {rows.map((r) => <Amount key={r.key} label={rows.length > 1 && r.kind === 'poste' ? `Total prévu, ${r.name}` : r.name} name={r.key} currency={currency} value={text[r.key]!} set={(v) => setText({ ...text, [r.key]: v })} errors={errors} />)}
    <p>À partir de {showMonth(month).toLowerCase()}.</p></Sheet>
}
