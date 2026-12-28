import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { LABEL, type Currency } from '../domain/money'
import { live } from '../domain/engine'
import { ACCOUNT_TYPES } from '../domain/defaults'
import type { Base, Doc, Errors, HistoryItem } from '../domain/types'
import { AmountInput } from './amount'
import { ask } from './ask'
import { useApp } from './state'

/** Fenêtre de saisie : <dialog> natif, donc focus piégé et touche Échap. */
export function Sheet({ title, children, onSubmit, submit, errors, busy, danger, extra, dirty = true }: {
  title: string; children: ReactNode; onSubmit?: () => void; submit?: string; errors?: Errors; busy?: boolean; danger?: ReactNode; extra?: ReactNode; dirty?: boolean
}) {
  const { close } = useApp()
  const ref = useRef<HTMLDialogElement>(null)
  const touched = useRef(false)
  const id = useId()
  useEffect(() => { ref.current?.showModal() }, [])
  // Quitter la page pendant une saisie : le navigateur demande confirmation au lieu de la perdre.
  useEffect(() => { const stay = (e: BeforeUnloadEvent) => { if (dirty && touched.current) e.preventDefault() }; window.addEventListener('beforeunload', stay); return () => window.removeEventListener('beforeunload', stay) }, [dirty])
  useEffect(() => {
    const first = errors && Object.keys(errors).length ? ref.current?.querySelector<HTMLElement>('[aria-invalid=true], [role=alert]') : null
    first?.focus(); first?.scrollIntoView({ block: 'center' })
  }, [errors])
  const quit = async () => { if (!busy && (!dirty || !touched.current || await ask('Fermer sans enregistrer ? Votre saisie sera perdue.', 'Fermer', true))) close() }
  const send = (e: FormEvent) => { e.preventDefault(); if (!busy) onSubmit?.() }
  const fields = ref.current ? [...ref.current.querySelectorAll('[data-field]')].map((x) => x.getAttribute('data-field')) : []
  const loose = Object.entries(errors ?? {}).filter(([k]) => !fields.includes(k))
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); void quit() }}>
      <form onSubmit={send} onChange={() => { touched.current = true }} noValidate>
        <div className="sub"><h2 id={id}>{title}</h2><button type="button" className="icon" aria-label="Fermer" onClick={() => void quit()}><X /></button></div>
        <div className="body">{children}
        {loose.map(([k, v]) => <p key={k} role="alert" tabIndex={-1} className="error">{v}</p>)}</div>
        {(submit || danger) && <div className="foot">{danger}{extra}{submit && <button className="cta" disabled={busy}>{busy ? 'Enregistrement…' : submit}</button>}</div>}
      </form>
    </dialog>
  )
}

export function Field({ label, name, errors, hint, children }: {
  label: string; name: string; errors?: Errors; hint?: ReactNode
  children: (p: { id: string; name: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode
}) {
  const id = useId(), error = errors?.[name]
  return (
    <div className="field" data-field={name}>
      <label htmlFor={id}>{label}</label>
      {children({ id, name, 'aria-invalid': !!error, ...(error || hint ? { 'aria-describedby': id + 'h' } : {}) })}
      {(error || hint) && <small id={id + 'h'} className={error ? 'error' : ''}>{error || hint}</small>}
    </div>
  )
}
type Common = { label: string; name: string; value: string; set: (v: string) => void; errors?: Errors; hint?: ReactNode }
export const Text = ({ label, name, value, set, errors, hint, type = 'text', max = 120, auto = 'off' }: Common & { type?: string; max?: number; auto?: string }) =>
  <Field {...{ label, name, errors, hint }}>{(p) => <input {...p} type={type} value={value} maxLength={type === 'text' || type === 'password' ? max : undefined} autoComplete={auto} onChange={(e) => set(e.target.value)} />}</Field>
export const Amount = ({ currency, label, ...c }: Common & { currency: Currency }) =>
  <Field {...c} label={`${label} (${LABEL[currency]})`}>{(p) => <AmountInput {...p} currency={currency} value={c.value} set={c.set} />}</Field>
export const Pick = ({ label, name, value, set, errors, hint, options, empty }: Common & { options: [string, string][] | ReactNode; empty?: string }) =>
  <Field {...{ label, name, errors, hint }}>{(p) => <select {...p} value={value} onChange={(e) => set(e.target.value)}>
    {empty !== undefined && <option value="">{empty}</option>}
    {Array.isArray(options) && Array.isArray(options[0]) ? (options as [string, string][]).map(([v, l]) => <option key={v} value={v}>{l}</option>) : (options as ReactNode)}
  </select>}</Field>
export const Check = ({ label, value, set }: { label: string; value: boolean; set: (v: boolean) => void }) =>
  <label className="check"><input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />{label}</label>
export const Choice = ({ legend, name, value, set, options }: { legend: string; name: string; value: string; set: (v: string) => void; options: [string, string][] }) =>
  <fieldset><legend>{legend}</legend><div className="choice">{options.map(([v, l]) =>
    <label key={v}><input type="radio" name={name} checked={value === v} onChange={() => set(v)} /><span>{l}</span></label>)}</div></fieldset>

const usable = <T extends Base & { archived?: boolean }>(list: T[], keep?: string) => live(list).filter((x) => !x.archived || x.id === keep)
export const accountOptions = (doc: Doc, keep?: string): [string, string][] =>
  usable(doc.accounts, keep).map((a) => [a.id, `${a.name} · ${ACCOUNT_TYPES[a.type]} · ${LABEL[a.currency]}`])
export const memberOptions = (doc: Doc): [string, string][] => live(doc.members).map((m) => [m.id, m.name])
export function categoryOptions(doc: Doc, kind: 'depense' | 'revenu', keep?: string): ReactNode {
  const all = usable(doc.categories, keep).filter((c) => c.kind === kind)
  const top = all.filter((c) => !c.parentId || !all.some((p) => p.id === c.parentId))
  return top.flatMap((c) => [<option key={c.id} value={c.id}>{c.name}</option>,
    ...all.filter((x) => x.parentId === c.id).map((x) => <option key={x.id} value={x.id}>{'\u2003› ' + x.name}</option>)])
}

const NAMES: Record<string, string> = { amount: 'montant', title: 'intitulé', payments: 'paiements', refunds: 'remboursements', date: 'date', due: 'échéance', categoryId: 'catégorie', memberId: 'personne', note: 'note',
  nature: 'fixe/variable', obligatory: 'obligatoire', unplanned: 'imprévue', opening: 'solde d’ouverture', name: 'nom', lines: 'enveloppes', income: 'revenus prévus', sent: 'montant envoyé', received: 'montant reçu', fees: 'frais' }
export function History({ items, currency }: { items: HistoryItem[]; currency?: Currency }) {
  return <details className="history"><summary>Historique ({items.length})</summary><ul>{[...items].reverse().map((h, i) => <li key={i}>
    {new Date(h.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} : {h.action}{h.by && ` · ${h.by}`}
    {h.before && ' · avant : ' + Object.entries(h.before).map(([k, v]) => `${NAMES[k] ?? k} ${typeof v === 'object' && v ? '(détail conservé)' : typeof v === 'boolean' ? (v ? 'oui' : 'non') : k === 'amount' && currency === 'CAD' ? Number(v) / 100 : v ?? 'vide'}`).join(', ')}
  </li>)}</ul></details>
}
/** Tableau large : il défile seul, au doigt comme au clavier. */
export const Scroll = ({ label, children }: { label: string; children: ReactNode }) => <div className="scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>
/** État d'envoi commun aux formulaires. */
export function useSubmit() {
  const { mutate, close } = useApp()
  const [errors, setErrors] = useState<Errors>({}), [busy, setBusy] = useState(false)
  const run = async (fn: Parameters<typeof mutate>[0], done: string, after: () => void = close, undo?: () => void) => {
    setBusy(true)
    const e = await mutate(fn, done, undefined, undo)
    setBusy(false)
    if (e) setErrors({ ...e }); else after()
  }
  return { errors, setErrors, busy, run }
}
