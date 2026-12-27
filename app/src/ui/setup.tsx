/** Mise en route : salaires et charges habituelles réglés en une seule fenêtre. */
import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { format, parseAmount, toInput, type Currency } from '../domain/money'
import { addMonths, monthOf } from '../domain/dates'
import { live, SALARY } from '../domain/engine'
import { InvalidError, save } from '../domain/commands'
import { amountAt, changeAmount } from '../domain/recurring'
import { autoSalaries, manualSalaries } from '../domain/upkeep'
import type { Errors } from '../domain/types'
import { accountOptions, Amount, Check, Pick, Sheet, Text, useSubmit } from './kit'
import { CategoryIcon } from './icons'
import { useApp } from './state'

const read = (text: string, c: Currency, key: string, e: Errors) => { const n = parseAmount(text, c); if (n === null || n <= 0) e[key] = 'Montant illisible.'; return n ?? 0 }
const guard = (e: Errors) => { if (Object.keys(e).length) throw new InvalidError(e) }

export function SalaryForm() {
  const { doc, today } = useApp()
  const { errors, busy, run } = useSubmit()
  const first = addMonths(monthOf(today), 1) + '-01', accounts = accountOptions(doc)
  const [rows, setRows] = useState(() => live(doc.members).filter((m) => !m.common).map((m) => {
    const old = live(doc.recurring).find((r) => r.categoryId === SALARY && r.memberId === m.id && !r.archived)
    return { m, old, amount: old ? toInput(old.amount, old.currency) : '', date: old?.start ?? first, accountId: old?.accountId || accounts[0]?.[0] || '', auto: old ? !!old.auto : true }
  }))
  const patch = (i: number, p: Partial<(typeof rows)[number]>) => setRows((l) => l.map((r, k) => (k === i ? { ...r, ...p } : r)))
  const cur = (r: (typeof rows)[number]): Currency => r.old?.currency ?? doc.accounts.find((a) => a.id === r.accountId)?.currency ?? doc.settings.displayCurrency
  return <Sheet title="Salaires du foyer" submit="Enregistrer" errors={errors} busy={busy} onSubmit={() => run((d, c) => {
    const e: Errors = {}, filled = rows.filter((r) => r.amount.trim())
    if (!filled.length) e._ = 'Indiquez au moins un salaire.'
    const amounts = filled.map((r) => read(r.amount, cur(r), 'amount-' + r.m.id, e))
    guard(e)
    return filled.reduce((acc, r, i) => save(acc, 'recurring', r.old ? { ...r.old, ...changeAmount(r.old, amounts[i]!, monthOf(today) + '-01'), accountId: r.accountId, auto: r.auto ? r.old.auto ?? today : undefined }
      : { kind: 'revenu', title: `Salaire ${r.m.name}`, amount: amounts[i]!, currency: cur(r), categoryId: SALARY, memberId: r.m.id, accountId: r.accountId, method: 'Virement', frequency: 'mensuel', every: 1, unit: 'mois', start: r.date, nature: 'fixe', obligatory: false, skipped: [], archived: false, note: '', ...(r.auto ? { auto: today } : {}) }, c), d)
  }, 'Salaires enregistrés. Ils reviennent chaque mois.')}>
    <p>Montant net habituel, repris chaque mois jusqu’à ce que vous le changiez. Chaque mois, l’application le compte comme reçu le jour de la paie. Décochez la case si vous préférez le confirmer vous-même.{rows.some((r) => r.old) && ' Un nouveau montant vaut à partir de ce mois : les échéances plus anciennes gardent le leur.'}</p>
    {rows.map((r, i) => <fieldset className="block" key={r.m.id}><legend>{r.m.name}</legend>
      <div className="two"><Amount label="Salaire net" name={'amount-' + r.m.id} currency={cur(r)} value={r.amount} set={(v) => patch(i, { amount: v })} errors={errors} />
        {r.old ? <div className="field"><label>Versement</label><p className="fixed">Le {Number(r.date.slice(8))} du mois</p></div> : <Text label="Prochain versement" name={'date-' + r.m.id} type="date" value={r.date} set={(v) => patch(i, { date: v })} errors={errors} />}</div>
      <Pick label="Versé sur" name={'account-' + r.m.id} value={r.accountId} set={(v) => patch(i, { accountId: v })} empty={accounts.length ? undefined : 'Aucun compte'} options={r.old ? accounts.filter(([id]) => doc.accounts.find((a) => a.id === id)!.currency === r.old!.currency) : accounts} />
      <Check label="Compter comme reçu automatiquement le jour de la paie" value={r.auto} set={(v) => patch(i, { auto: v })} />
      {r.auto && <small>Valable à partir d’aujourd’hui. Le solde augmentera même si le virement a du retard : décochez alors le salaire dans « Mon mois ».</small>}</fieldset>)}
  </Sheet>
}

/** Salaires permanents : ce qui revient chaque mois, d'un coup d'œil, sur « Mon mois ». */
export function Permanent() {
  const { doc, today, show, mutate } = useApp()
  const list = live(doc.recurring).filter((r) => r.kind === 'revenu' && r.categoryId === SALARY && !r.archived && (!r.end || r.end >= today)), manual = manualSalaries(doc)
  const missing = live(doc.members).filter((m) => !m.common && !list.some((r) => r.memberId === m.id))
  const edit = () => show(<SalaryForm />)
  if (!list.length) return <button className="dkshortcut" onClick={edit}><span>Ajouter nos salaires fixes<small>Une seule fois : ils reviendront chaque mois.</small></span><ChevronRight /></button>
  return <div className="note dkfixed"><p><b>Revenus permanents, chaque mois</b></p>
    {list.map((r) => <p key={r.id}>{r.title} : <b>{format(amountAt(r, today), r.currency)}</b><small>Le {Number(r.start.slice(8))} du mois · {r.auto ? 'compté automatiquement' : 'à confirmer chaque mois'}</small></p>)}
    {missing.map((m) => <p key={m.id}>Salaire {m.name} : à indiquer</p>)}
    <span className="actions">{manual.length > 0 && <button className="cta small" onClick={() => void mutate((d, c) => autoSalaries(d, c), 'Salaires comptés automatiquement chaque mois, à la date de paie.')}>Compter automatiquement chaque mois</button>}<button className="soft" onClick={edit}>{missing.length ? 'Compléter' : 'Modifier'} les salaires</button></span></div>
}

const USUAL = ['logement', 'electricite', 'eau', 'menage', 'internet', 'telephone', 'loisirs', 'education', 'assurances', 'abonnements'].map((x) => 'cat-' + x)
export function ChargesForm() {
  const { doc, today } = useApp()
  const { errors, busy, run } = useSubmit()
  const accounts = accountOptions(doc), next = addMonths(monthOf(today), 1)
  const [accountId, setAccount] = useState(accounts[0]?.[0] ?? '')
  const cur = doc.accounts.find((a) => a.id === accountId)?.currency ?? doc.settings.displayCurrency
  const [rows, setRows] = useState(() => USUAL.flatMap((id) => { const c = live(doc.categories).find((x) => x.id === id && !x.archived); return c && !live(doc.recurring).some((r) => r.categoryId === id && !r.archived) ? [{ c, amount: '', date: next + '-05' }] : [] }))
  const patch = (id: string, p: { amount?: string; date?: string }) => setRows((l) => l.map((r) => (r.c.id === id ? { ...r, ...p } : r)))
  if (!rows.length) return <Sheet title="Charges habituelles" dirty={false}><p>Toutes les charges proposées sont déjà réglées. Modifiez-les dans « Factures et échéances », partie « Récurrentes ».</p></Sheet>
  return <Sheet title="Charges habituelles" submit="Enregistrer" errors={errors} busy={busy} onSubmit={() => run((d, c) => {
    const e: Errors = {}, filled = rows.filter((r) => r.amount.trim())
    if (!filled.length) e._ = 'Remplissez au moins une ligne.'
    const amounts = filled.map((r) => read(r.amount, cur, r.c.id, e))
    guard(e)
    return filled.reduce((acc, r, i) => save(acc, 'recurring', { kind: 'depense', title: r.c.name, amount: amounts[i]!, currency: cur, categoryId: r.c.id, memberId: 'mem-commun', accountId, method: 'Virement', frequency: 'mensuel', every: 1, unit: 'mois', start: r.date, nature: r.c.nature, obligatory: r.c.obligatory, skipped: [], archived: false, note: '' }, c), d)
  }, 'Charges enregistrées.')}>
    <p>Remplissez seulement ce qui vous concerne. Pour une charge variable, mettez une estimation : vous corrigerez à chaque facture.</p>
    <Pick label="Payées depuis" name="accountId" value={accountId} set={setAccount} empty={accounts.length ? undefined : 'Aucun compte'} options={accounts} />
    {rows.map((r) => <div className="setup" key={r.c.id}><CategoryIcon doc={doc} id={r.c.id} /><Amount label={r.c.name} name={r.c.id} currency={cur} value={r.amount} set={(v) => patch(r.c.id, { amount: v })} errors={errors} />
      <Text label="Prochaine échéance" name={'date-' + r.c.id} type="date" value={r.date} set={(v) => patch(r.c.id, { date: v })} /></div>)}
  </Sheet>
}
