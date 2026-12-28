/** Import d'un relevé de compte : fichier, vérification des lignes, puis enregistrement en une seule fois. */
import { useMemo, useState } from 'react'
import { format, LABEL } from '../domain/money'
import { showDate } from '../domain/dates'
import { live } from '../domain/engine'
import { addLines, readLines, readTable, type Columns, type Line, type Role, type Table } from '../domain/statement'
import { categoryOptions, Field, Pick, Sheet, useSubmit } from './kit'
import { Secret } from './secret'
import { useApp } from './state'

const ROLES: [Role, string][] = [['date', 'Date'], ['label', 'Libellé'], ['amount', 'Montant signé'], ['debit', 'Sorties'], ['credit', 'Entrées']]
/** Une banque écrit souvent en Windows-1252 : un texte qui n'est pas de l'UTF-8 valide est relu ainsi. */
async function textOf(file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return new TextDecoder('windows-1252').decode(bytes) }
}

export function StatementForm() {
  const { doc, today } = useApp(), { errors, setErrors, busy, run } = useSubmit()
  const accounts = live(doc.accounts).filter((a) => !a.archived), [accountId, setAccount] = useState(accounts[0]?.id ?? ''), account = accounts.find((a) => a.id === accountId)
  const [text, setText] = useState(''), [columns, setColumns] = useState<Columns | null>(null)
  const [picked, setPicked] = useState<Record<string, boolean>>({}), [targets, setTargets] = useState<Record<string, string>>({})
  const table = useMemo<Table | null>(() => (text && account ? readTable(text, account.currency) : null), [text, account]), used = columns ?? table?.columns
  const read = useMemo(() => (table && account && used ? readLines(doc, account, { ...table, columns: used }, today) : null), [table, account, used, doc, today])
  const lines = read?.lines ?? [], fresh = lines.filter((l) => !l.why), known = lines.filter((l) => l.why), chosen = lines.filter((l) => picked[l.id] ?? !l.why)
  const target = (l: Line) => targets[l.id] ?? l.target, loose = chosen.filter((l) => !target(l)).length
  const open = async (file: File | undefined) => {
    setErrors({}); setColumns(null); setPicked({}); setTargets({}); setText('')
    if (!file) return
    if (/\.(xlsx?|ods|pdf|numbers)$/i.test(file.name)) return setErrors({ file: 'Ce format n’est pas lu. Demandez le relevé en CSV, ou enregistrez la feuille en CSV.' })
    if (file.size > 5_000_000) return setErrors({ file: 'Fichier trop volumineux.' })
    setText(await textOf(file))
  }
  const row = (l: Line) => <div className="stmt" key={l.id}><label className="check"><input type="checkbox" disabled={!!l.why && l.why !== 'déjà saisie'} checked={picked[l.id] ?? !l.why} onChange={(e) => setPicked({ ...picked, [l.id]: e.target.checked })} /><span>{l.label}<small>{showDate(l.date)}{l.why && ` · ${l.why}`}</small></span></label>
    <b className={l.amount > 0 ? 'green' : ''}>{l.amount > 0 ? <Secret>+ {format(l.amount, account!.currency)}</Secret> : format(l.amount, account!.currency)}</b>
    {(picked[l.id] ?? !l.why) && <select aria-label={`Poste : ${l.label}`} value={target(l)} onChange={(e) => setTargets({ ...targets, [l.id]: e.target.value })}><option value="">À classer (Autres)</option>{categoryOptions(doc, l.amount < 0 ? 'depense' : 'revenu')}
      <optgroup label={l.amount < 0 ? 'Virement vers' : 'Virement depuis'}>{accounts.filter((a) => a.id !== accountId && a.currency === account!.currency).map((a) => <option key={a.id} value={'vers:' + a.id}>{a.name}</option>)}</optgroup></select>}</div>
  return <Sheet title="Importer un relevé" submit={chosen.length ? `Enregistrer ${chosen.length} ligne${chosen.length > 1 ? 's' : ''}` : undefined} errors={errors} busy={busy} dirty={!!text}
    onSubmit={() => run((d, c) => addLines(d, d.accounts.find((a) => a.id === accountId)!, chosen.map((l) => ({ ...l, target: target(l) || (l.amount > 0 ? 'rev-9' : '') })), c), `${chosen.length} ligne${chosen.length > 1 ? 's' : ''} enregistrée${chosen.length > 1 ? 's' : ''}.`)}>
    <Pick label="Compte du relevé" name="accountId" value={accountId} set={(v) => { setAccount(v); setPicked({}); setTargets({}) }} errors={errors} empty={accounts.length ? undefined : 'Créez d’abord un compte'} options={accounts.map((a): [string, string] => [a.id, `${a.name} · ${LABEL[a.currency]}`])} />
    <Field label="Fichier CSV" name="file" errors={errors}>{(p) => <input {...p} type="file" accept=".csv,.txt,.tsv,text/csv" disabled={!account} onChange={(e) => void open(e.target.files?.[0])} />}</Field>
    {table && used && <details open={!lines.length}><summary>Colonnes du fichier</summary><div className="two">{ROLES.map(([r, l]) => <Pick key={r} label={l} name={'col-' + r} value={String(used[r])} set={(v) => setColumns({ ...used, [r]: Number(v) })} options={[['-1', 'Aucune'], ...table.head.map((h, i): [string, string] => [String(i), h || `Colonne ${i + 1}`])]} />)}</div></details>}
    {read && <p role="status">{fresh.length ? `${fresh.length} nouvelle${fresh.length > 1 ? 's' : ''}` : 'Aucune nouvelle ligne'}{known.length ? `, ${known.length} écartée${known.length > 1 ? 's' : ''}` : ''}{read.unread ? `, ${read.unread} non lue${read.unread > 1 ? 's' : ''}` : ''}{loose ? `, ${loose} à classer` : ''}.</p>}
    {fresh.map(row)}
    {known.length > 0 && <details><summary>Lignes écartées ({known.length})</summary>{known.map(row)}</details>}
  </Sheet>
}
