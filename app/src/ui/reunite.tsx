/** « Réunir » : ajoute au budget ouvert les saisies d'un autre budget du foyer, sans rien remplacer. */
import { useEffect, useMemo, useState } from 'react'
import { showDate } from '../domain/dates'
import { format } from '../domain/money'
import { compare, reunite, type Candidate, type Reunited } from '../domain/reunite'
import type { Doc, Errors } from '../domain/types'
import { markJoined, readBackup, Session } from '../services/vault'
import { Pick, Sheet, Text } from './kit'
import { errorsOf, useApp } from './state'

/** `ready` : budget déjà ouvert sur cet appareil. `file` : il vient d'une sauvegarde. */
export function Reunite({ ready, file: fromFile }: { ready?: Doc; file?: boolean }) {
  const [other, setOther] = useState<Doc | null>(ready ?? null)
  return other ? <Choose other={other} local={!fromFile} /> : <Open file={!!fromFile} done={setOther} />
}

function Open({ file: wanted, done }: { file: boolean; done: (d: Doc) => void }) {
  const [file, setFile] = useState<File | null>(null), [pass, setPass] = useState(''), [errors, setErrors] = useState<Errors>({}), [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true); setErrors({})
    try {
      if (!wanted) return done((await Session.unlock(pass)).doc)
      if (!file) throw new Error('Choisissez un fichier.')
      const b = await readBackup(await file.text(), pass)
      if (b.kind !== 'v2') throw new Error('Ce fichier vient de l’ancienne application : utilisez « Restaurer ».')
      done(b.doc)
    } catch (e) { setErrors(wanted ? errorsOf(e) : { pass: Object.values(errorsOf(e))[0]! }); setBusy(false) }
  }
  return <Sheet title="Réunir les saisies" submit="Ouvrir" errors={errors} busy={busy} dirty={false} onSubmit={() => void submit()}>
    {wanted && <div className="field"><label htmlFor="rf">Fichier de sauvegarde (.ffos)</label><input id="rf" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>}
    <Text label={wanted ? 'Phrase secrète du fichier' : 'Phrase secrète du budget resté sur cet appareil'} name="pass" type="password" value={pass} set={setPass} errors={errors} max={200} /></Sheet>
}

function Choose({ other, local }: { other: Doc; local: boolean }) {
  const { doc, mutate, close, session } = useApp()
  const r = useMemo(() => compare(doc, other), [doc, other])
  const [picked, setPicked] = useState<Record<string, boolean>>({}), [links, setLinks] = useState<Record<string, string>>({}), [errors, setErrors] = useState<Errors>({}), [busy, setBusy] = useState(false), [result, setResult] = useState<Reunited | null>(null)
  const nothing = !r.candidates.length && !r.plans
  useEffect(() => { if (nothing && local && session.shared) void markJoined() }, [nothing])
  const on = (c: Candidate) => picked[c.id] ?? !c.twin, ids = new Set(r.candidates.filter(on).map((c) => c.id))
  if (result) return <Sheet title="Saisies réunies" submit="Terminer" dirty={false} onSubmit={close}><p><b>{result.added} saisie{result.added > 1 ? 's' : ''} ajoutée{result.added > 1 ? 's' : ''}.</b></p>
    {result.refused.length > 0 && <div role="alert"><p className="error">Non ajoutées, à reprendre à la main :</p>{result.refused.map((x, i) => <p key={i}><b>{x.name}</b> : {x.why}</p>)}</div>}</Sheet>
  if (nothing) return <Sheet title="Réunir les saisies" submit="Terminer" dirty={false} onSubmit={close}><p>Tout est déjà dans le budget ouvert.</p></Sheet>
  const submit = async () => {
    setBusy(true); setErrors({})
    let out: Reunited | null = null
    const accounts = Object.fromEntries(r.accounts.map((a) => [a.account.id, links[a.account.id] ?? a.to]))
    const e = await mutate((d, c) => { out = reunite(d, other, { ids, accounts, plans: r.plans }, c); return out.doc }, undefined, 'Avant réunion')
    setBusy(false)
    if (e) return setErrors(e)
    // Tout a été vu et choisi : ce budget resté sur l'appareil n'est plus proposé, mais il y reste.
    if (local && session.shared) await markJoined()
    setResult(out)
  }
  const line = (c: Candidate) => <label className="check" key={c.id}><input type="checkbox" checked={on(c)} onChange={(e) => setPicked({ ...picked, [c.id]: e.target.checked })} /><span><b>{c.name}</b> {format(c.amount, c.currency)}<small>{showDate(c.date)}{c.twin && <em className="error"> · {c.twin}</em>}</small></span></label>
  const sure = r.candidates.filter((c) => !c.twin), twins = r.candidates.filter((c) => c.twin)
  return <Sheet title="Réunir les saisies" submit={ids.size ? `Ajouter ${ids.size} saisie${ids.size > 1 ? 's' : ''}` : r.plans ? 'Reprendre les prévisions' : 'Ne rien ajouter'} errors={errors} busy={busy} dirty={false} onSubmit={() => void submit()}>
    <p>Rien n’est remplacé ni effacé.{r.known > 0 && ` ${r.known} déjà présente${r.known > 1 ? 's' : ''}.`}</p>
    {r.accounts.map((a) => <Pick key={a.account.id} label={`« ${a.account.name} » correspond à`} name={'c-' + a.account.id} value={links[a.account.id] ?? a.to} set={(v) => setLinks({ ...links, [a.account.id]: v })}
      empty={`Nouveau compte, départ ${format(a.account.opening, a.account.currency)}`} options={a.options.map((o): [string, string] => [o.id, o.name])} />)}
    {sure.length > 0 && <fieldset className="reunir"><legend>À ajouter</legend>{sure.map(line)}</fieldset>}
    {twins.length > 0 && <fieldset className="reunir"><legend>Peut-être déjà comptées</legend>{twins.map(line)}</fieldset>}
  </Sheet>
}
