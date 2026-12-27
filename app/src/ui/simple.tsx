/** « Mon mois » : l'essentiel à cocher, à noter et à demander, sans quitter l'écran. */
import { useMemo, useState, type FormEvent, useRef } from 'react'
import { flushSync } from 'react-dom'
import { Camera, Check, ChevronRight, Plus } from 'lucide-react'
import { format, LABEL, parseAmount, toInput } from '../domain/money'
import { lastDay, monthOf, showDate, showMonth } from '../domain/dates'
import { live } from '../domain/engine'
import { beyondPlan, isBill, isDone, lastQuick, openLeft, payDay, quickExtra, quickPay, quickReal, quickUndo, quickView, setUnused, type QuickLine } from '../domain/quick'
import { setSettings, type Clock } from '../domain/commands'
import type { Doc, Errors } from '../domain/types'
import { canRead } from '../services/ocr'
import { recall, remember } from '../services/remember'
import { AmountInput } from './amount'
import { ask as confirmed } from './ask'
import { Assistant } from './assistant'
import { CoachPanel } from './coach'
import { Devices } from './devices'
import { Disputes } from './disputes'
import { lastBackup } from './files'
import { Explorer } from './explorer'
import { Closure, Pots } from './pots'
import { closureOf } from '../domain/pots'
import { Steps } from './home'
import { CategoryIcon } from './icons'
import { categoryOptions } from './kit'
import { Permanent } from './setup'
import { PasteList } from './pastelist'
import { useApp, type View } from './state'

const FILTERS = ['Tout', 'À régler', 'Terminés'] as const
const LINKS: [View, string][] = [['journal', 'Voir les opérations'], ['charges', 'Factures et échéances'], ['projets', 'Épargne et projets'], ['comptes', 'Comptes et placements'], ['vie', 'Coût de la vie'], ['accueil', 'Vue détaillée'], ['reglages', 'Sauvegardes et réglages']]
/** Poste payé en une fois : le montant saisi vaut pour tout le mois. Une enveloppe reçoit au contraire plusieurs achats. */
const once = (l: QuickLine) => isBill(l) || (l.fixed && l.id !== 'cat-loisirs')

export function Simple() {
  const { doc, month, today, mutate, toast, show, go, session } = useApp()
  const v = useMemo(() => quickView(doc, month, today), [doc, month, today]), f = (n: number) => format(n, v.currency), unit = LABEL[v.currency]
  /** Le relâchement du clic place le curseur et défait la sélection : elle est refaite une fois, tant que rien n'est tapé. */
  const fresh = useRef(false)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('Tout'), [account, choose] = useState(() => (session.demo ? '' : recall('compte'))), [busy, setBusy] = useState(false)
  const setAccount = (id: string) => { choose(id); if (!session.demo) remember('compte', id) }
  const [open, setOpen] = useState(''), [amount, setAmount] = useState(''), [date, setDate] = useState(payDay(month, today)), [error, setError] = useState(''), [total, setTotal] = useState(true), [final, setFinal] = useState(true)
  // Changer de mois referme la ligne ouverte : sa date et son montant appartenaient au mois quitté.
  const [seen, setSeen] = useState(month)
  if (seen !== month) { setSeen(month); setOpen(''); setAmount(''); setDate(payDay(month, today)); setError('') }
  if (!live(doc.accounts).length) return <Steps />
  const future = month > monthOf(today), from = v.accounts.find((a) => a.id === account) ?? v.accounts[0], blocked = busy || future || !from
  const released = new Set(closureOf(doc, month)?.released)
  const covered = v.lines.filter(isDone).length, counted = v.lines.filter((l) => l.planned > 0).length

  /** Écrit, puis rend la première erreur. Un double appui ne passe pas deux fois. */
  const run = async (fn: (d: Doc, c: Clock) => Doc, done: string, undo?: () => void): Promise<string | null> => {
    if (busy) return null
    setBusy(true)
    const e: Errors | null = await mutate((d, c) => { if (d !== doc) throw new Error('Le budget vient de changer. Vérifiez le montant puis recommencez.'); return fn(d, c) }, done, undefined, undo)
    setBusy(false)
    const why = e ? Object.values(e)[0]! : null
    if (why) { setError(why); toast(why) } else { setError(''); setOpen(''); setAmount('') }
    return why
  }
  const undoLast = (l: QuickLine) => void mutate((d, c) => quickUndo(d, l, month, c), `${l.name} : saisie annulée.`)
  const pay = (l: QuickLine) => run((d, c) => quickPay(d, l, { month, amount: l.left, accountId: from!.id, date: payDay(month, today) }, c), `${l.name} : ${f(l.left)} ${l.kind === 'revenu' ? 'reçus' : 'enregistrés'} sur ${from!.name}.`, () => undoLast(l))
  const undo = async (l: QuickLine) => {
    const last = lastQuick(doc, l, month)
    if (!last) { toast('Ce poste a été réglé depuis les opérations. Corrigez-le à cet endroit.'); return go('journal', { categoryId: l.categoryId, paidIn: month, ...(l.memberId ? { memberId: l.memberId } : {}) }) }
    if (await confirmed(`Annuler la saisie de ${f(last.amount)} pour ${l.name} ?`, 'Annuler la saisie', true)) void run((d, c) => quickUndo(d, l, month, c), `${l.name} : saisie annulée.`)
  }
  /** Ouvre un poste : le montant proposé est affiché et sélectionné dans le même geste, avant toute frappe. Différer d'une image mêlait les premiers chiffres tapés au montant proposé. */
  const start = (l: QuickLine) => {
    const whole = once(l), n = whole ? (l.paid > 0 ? l.paid : l.left) : 0
    flushSync(() => { setOpen(l.id); setTotal(whole || !l.paid); setFinal(whole); setAmount(n > 0 ? toInput(n, v.currency) : ''); setDate(payDay(month, today)); setError('') })
    const el = document.getElementById('reel-' + l.id) as HTMLInputElement | null
    el?.focus(); el?.select()
  }
  const toggle = (l: QuickLine) => { if (open === l.id) { setOpen(''); setAmount(''); setError('') } else start(l) }
  const submit = (l: QuickLine) => (e: FormEvent) => {
    e.preventDefault()
    if (open !== l.id) return
    const n = parseAmount(amount, v.currency)
    if (n === null || n < 0) return setError(v.currency === 'CAD' ? 'Montant illisible. Exemple : 85,25.' : 'Montant illisible. Le FCFA s’écrit sans décimale, par exemple 12 500.')
    if (!n && !l.paid) return setError(l.kind === 'revenu' ? 'Indiquez le montant reçu.' : 'Rien dépensé ? Laissez ce poste vide : son montant ira à la Cagnotte quand vous clôturerez le mois.')
    const sum = total ? n : l.paid + n, ends = final && l.planned > 0 && sum < l.planned
    void run((d, c) => quickReal(d, l, { month, amount: n, accountId: from!.id, date, total, final: ends }, c), `${l.name} : ${f(sum)} ${l.kind === 'revenu' ? 'reçus' : 'dépensés'}${ends ? ', poste terminé' : ''}.`, !total || !l.paid ? () => undoLast(l) : undefined)
  }

  const closed = !!closureOf(doc, month)
  const idle = (l: QuickLine, yes: boolean) => void run((d, c) => setUnused(d, l.categoryId, month, yes, c), yes ? `${l.name} : non utilisée. ${f(l.planned)} ne sont plus réservés et pourront aller à la Cagnotte.` : `${l.name} : de nouveau prévue.`)
  const status = (l: QuickLine) => {
    const verb = l.kind === 'revenu' ? 'reçus' : 'payés', gap = f(Math.abs(l.left))
    if (l.planned <= 0) return `${l.paid > 0 ? `${f(l.paid)} ${verb} · ` : ''}Sans montant prévu`
    if (l.unused) return 'Non utilisée ce mois-ci'
    if (l.left < 0) return `${gap} de plus que prévu`
    if (l.settled) return `Terminé, ${gap} de moins que prévu`
    if (released.has(l.categoryId) && l.left > 0) return `${l.paid > 0 ? `${f(l.paid)} ${verb} · ` : ''}Non dépensé, passé à la Cagnotte`
    if (!l.left) return l.kind === 'revenu' ? 'Reçu comme prévu' : l.fixed ? 'Réglé comme prévu' : 'Enveloppe utilisée'
    return l.paid > 0 ? `${f(l.paid)} ${verb} · Reste ${gap}` : l.kind === 'revenu' ? 'À recevoir' : l.fixed ? 'À régler' : 'Disponible'
  }
  const row = (l: QuickLine) => {
    const done = isDone(l) && !l.unused, share = l.planned > 0 ? Math.min(100, Math.round((l.paid * 100) / l.planned)) : 0, on = open === l.id
    const typed = on ? parseAmount(amount, v.currency) : null, sum = typed === null ? null : total ? typed : l.paid + typed, gap = sum === null || l.planned <= 0 ? null : sum - l.planned
    return <form className={'dkline' + (done ? ' ok' : l.unused ? ' off' : '') + (on ? ' on' : '')} key={l.id} onSubmit={submit(l)} noValidate>
      <div className="dkrow">
        {l.planned > 0 ? <button type="button" className="dkcheck" role="checkbox" aria-checked={done} aria-label={`${done ? 'Annuler' : l.kind === 'revenu' ? 'Marquer reçu' : 'Marquer réglé'} : ${l.name}`} disabled={blocked} onClick={() => void (done ? undo(l) : pay(l))}><i>{done && <Check />}</i></button>
          : <button type="button" className="dkcheck" aria-label={`Ajouter une dépense : ${l.name}`} disabled={blocked} onClick={() => toggle(l)}><i><Plus /></i></button>}
        <button type="button" className="dkname" aria-expanded={on} onClick={() => toggle(l)}>
          <strong>{l.name}</strong>{l.planned > 0 && <span>Prévu {f(l.planned)}</span>}
          {l.planned > 0 && l.paid > 0 && !done && <i className="dkgauge" aria-hidden><i style={{ width: share + '%' }} /></i>}
          <small className={l.left < 0 && l.planned > 0 && l.kind === 'depense' ? 'error' : ''}>{status(l)}</small></button>
        <span className="dkreal"><AmountInput id={'reel-' + l.id} aria-label={`Montant réel : ${l.name}`} aria-invalid={on && !!error} disabled={blocked} currency={v.currency} placeholder="Saisir" value={on ? amount : l.paid > 0 ? toInput(l.paid, v.currency) : ''} onFocus={() => { if (!on) { fresh.current = true; start(l) } }} onClick={(e) => { if (fresh.current) e.currentTarget.select(); fresh.current = false }} set={(t) => { fresh.current = false; setAmount(t); setError('') }} /></span>
      </div>
      {l.kind === 'depense' && l.planned > 0 && !l.paid && !closed && <label className="dkunused"><input type="checkbox" aria-label={`Non utilisée : ${l.name}`} checked={!!l.unused} disabled={busy} onChange={(e) => idle(l, e.target.checked)} />Non utilisée</label>}
      {on && <div className="dkedit">
        {l.paid > 0 && <div className="dkpills" role="group" aria-label="Sens du montant saisi"><button type="button" aria-pressed={total} onClick={() => { setTotal(true); setAmount(toInput(l.paid, v.currency)) }}>Total du mois</button><button type="button" aria-pressed={!total} onClick={() => { setTotal(false); setAmount('') }}>{l.kind === 'revenu' ? 'Reçu en plus' : 'Dépense en plus'}</button></div>}
        {gap !== null && <p className={'dkgap' + (gap > 0 && l.kind === 'depense' ? ' error' : '')} role="status">{!total && typed ? `Total ${f(sum!)}. ` : ''}{gap > 0 ? `${f(gap)} de plus que prévu.` : gap < 0 ? `${f(-gap)} de moins que prévu.` : 'Exactement le montant prévu.'}</p>}
        {gap !== null && gap < 0 && sum! > 0 && <label className="check"><input type="checkbox" checked={final} onChange={(e) => setFinal(e.target.checked)} /><span>C’est tout pour ce mois<small>{l.kind === 'revenu' ? 'Le reste ne sera plus attendu.' : `Les ${f(-gap)} restants ne seront plus réservés et pourront aller à la Cagnotte.`}</small></span></label>}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="dksend"><label>Date<input type="date" value={date} min={month + '-01'} max={month === monthOf(today) ? today : lastDay(month)} onChange={(e) => setDate(e.target.value)} /></label><button className="cta" disabled={blocked}>Valider</button></div>
        <span className="actions"><button type="button" className="soft quiet" onClick={() => toggle(l)}>Fermer</button>
          {l.paid > 0 && <button type="button" className="soft quiet" onClick={() => void undo(l)}>Annuler la dernière saisie</button>}
          <button type="button" className="soft quiet" onClick={() => go('journal', { categoryId: l.categoryId, paidIn: month, ...(l.memberId ? { memberId: l.memberId } : {}) })}>Opérations</button></span></div>}
    </form>
  }
  const groups: [string, QuickLine[]][] = [['Salaires', v.salaries], ['Charges fixes', v.lines.filter((l) => l.fixed)], ['Dépenses variables', v.lines.filter((l) => !l.fixed)]]
  const keep = (l: QuickLine) => filter === 'Tout' || (filter === 'Terminés' ? isDone(l) : openLeft(l) > 0)
  const shown = groups.map(([t, l]) => [t, l.filter(keep)] as const).filter(([, l]) => l.length)

  return <div className="dk"><Disputes /><Steps />
    <section className="dkhero">
      <div><small>Solde du mois · {unit}</small><h2>{f(v.balance)}</h2><span>Entrées {f(v.received)} · Dépenses {f(v.spent)}{v.transfers !== 0 && ` · Virements nets ${f(v.transfers)}`}</span></div>
      <div><small>Reste prévu après dépenses</small><b>{v.forecast === null ? 'À définir' : f(v.forecast)}</b><span>{v.forecast === null ? 'Aucun budget pour ce mois.' : `Budget ${f(v.planned)} · ${covered}/${counted} postes couverts${v.reserved ? `. ${f(v.reserved)} de charges dues hors enveloppe déjà retirés.` : ''}`}</span>
        {counted > 0 && <i className="dkgauge" role="img" aria-label={`${covered} postes couverts sur ${counted}`}><i style={{ width: `${(covered * 100) / counted}%` }} /></i>}</div>
    </section>
    <div className="dkpills dkjump">{canRead() && !future && <button className="dkscan" aria-label="Lire un reçu en photo" onClick={() => { document.getElementById('lire-recu')?.click(); document.getElementById('saisie')?.scrollIntoView() }}><Camera />Reçu</button>}{([['saisie', 'Assistant'], ...(month === monthOf(today) ? [['coach', 'Coach']] : []), ['graphique', 'Graphiques']] as [string, string][]).map(([id, t]) => <button key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' })}>{t}</button>)}</div>
    {v.others.map((o) => <div className="note other" role="note" key={o.currency}><span>Ce mois compte aussi des montants en {LABEL[o.currency]}, absents des chiffres de cet écran : {[o.spent !== 0 && `${format(o.spent, o.currency)} de dépenses`, o.received !== 0 && `${format(o.received, o.currency)} de revenus`, o.planned > 0 && `${format(o.planned, o.currency)} de budget`].filter(Boolean).join(', ')}.</span>
      <span className="actions"><button className="soft" onClick={() => void mutate((d) => setSettings(d, { displayCurrency: o.currency }), `Totaux affichés en ${LABEL[o.currency]}. Vos opérations ne changent pas.`)}>Voir en {LABEL[o.currency]}</button><button className="soft" onClick={() => go('accueil')}>Tout réunir en Vue détaillée</button></span></div>)}
    <div className="dkcols"><div>
      <section className="dkpanel" id="cocher">
        <div className="sub"><h2>À cocher</h2>{v.accounts.length > 1 && <label className="dkaccount">Compte<span className="sr"> utilisé</span><select value={from?.id} onChange={(e) => setAccount(e.target.value)}>{v.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}</div>
        {(future || !from) && <p>{future ? 'Mois à venir. Les paiements seront possibles dès son premier jour.' : !from ? `Aucun compte en ${unit} ouvert à cette date. Ajoutez-en un dans Comptes, ou changez la devise affichée.` : ''}</p>}
        {v.budget === 'repris' && <p className="note">Enveloppes reprises du dernier budget.{month >= monthOf(today) && ' La première saisie les enregistre pour ce mois.'}</p>}
        <div className="dkpills" role="group" aria-label="Filtrer les postes">{FILTERS.map((x) => <button key={x} aria-pressed={filter === x} onClick={() => setFilter(x)}>{x}</button>)}</div>
        {shown.map(([t, l]) => <div key={t}><h3 className="dkhead">{t}<small aria-hidden>Montant réel</small></h3>{l.map(row)}</div>)}
        {filter === 'Tout' && <Permanent />}
        {!v.budget && <button className="cta wide" onClick={() => go('budget')}>Préparer mes enveloppes</button>}
        {!shown.length && !!v.budget && <p className="empty">{filter === 'À régler' ? 'Tout est couvert pour ce mois.' : 'Rien à afficher ici.'}</p>}
        <div className="dkhelp"><p>Cochez si le montant prévu a été payé. S’il a été plus élevé ou plus faible, saisissez le montant réel dans la case, puis validez.</p><span className="actions"><button className="soft" onClick={() => go('budget')}>Modifier le budget</button>{month >= monthOf(today) && <button className="soft" onClick={() => show(<PasteList key={month} month={month} />)}>Coller ma liste</button>}</span></div>
        <Extra key={month} v={v} blocked={blocked} run={run} accountId={from?.id ?? ''} />
        <Closure key={'c' + month} />
        <Notes key={'n' + month} />
      </section>
        <Pots />
        <section className="dkpanel dkshort"><h2>Mes raccourcis</h2>{LINKS.map(([to, t]) => <button className="dkshortcut" key={to} onClick={() => go(to)}><span>{t}{to === 'reglages' && !session.demo && <small>{lastBackup() ? `Dernière sauvegarde le ${showDate(lastBackup()!)}` : 'Aucune sauvegarde exportée depuis cet appareil'}</small>}</span><ChevronRight /></button>)}
          {session.shared && <button className="dkshortcut" onClick={() => show(<Devices />)}>Mes appareils<ChevronRight /></button>}</section>
      </div>
      <div>
        <Assistant account={from?.id ?? ''} />
        <CoachPanel />
      </div></div>
    <div id="graphique"><Explorer /></div>
  </div>
}

function Extra({ v, blocked, run, accountId }: { v: ReturnType<typeof quickView>; blocked: boolean; run: (fn: (d: Doc, c: Clock) => Doc, done: string) => Promise<string | null>; accountId: string }) {
  const { doc, month, today, go } = useApp()
  const [on, setOn] = useState(false), [x, setX] = useState({ reason: '', amount: '', categoryId: 'cat-imprevus' }), [error, setError] = useState('')
  const known = live(doc.categories).some((c) => c.id === x.categoryId && !c.archived), id = known ? x.categoryId : live(doc.categories).find((c) => c.kind === 'depense' && !c.archived)!.id
  const send = async (e: FormEvent) => {
    e.preventDefault()
    const n = parseAmount(x.amount, v.currency)
    if (!x.reason.trim()) return setError('Précisez le motif.')
    if (!n || n < 0) return setError('Montant illisible.')
    const why = await run((d, c) => quickExtra(d, { month, amount: n, accountId, date: payDay(month, today), categoryId: id, reason: x.reason }, c), `${x.reason.trim()} : ${format(n, v.currency)} enregistrés.`)
    if (why) setError(why); else { setOn(false); setX({ reason: '', amount: '', categoryId: 'cat-imprevus' }) }
  }
  const b = beyondPlan(doc, v), name = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? ''
  return <section className="dkextra"><label className="check"><input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); setError('') }} />Dépense non prévue</label>
    {on && <form onSubmit={send} noValidate>
      <label>Motif<input maxLength={100} placeholder="Ex. Réparation du frigo" value={x.reason} onChange={(e) => setX({ ...x, reason: e.target.value })} /></label>
      <label>Montant en {LABEL[v.currency]}<AmountInput currency={v.currency} value={x.amount} set={(amount) => setX((o) => ({ ...o, amount }))} /></label>
      <label>Catégorie<select value={id} onChange={(e) => setX({ ...x, categoryId: e.target.value })}>{categoryOptions(doc, 'depense')}</select></label>
      {error && <p role="alert" className="error">{error}</p>}<button className="cta" disabled={blocked}>Enregistrer la dépense</button></form>}
    {b.total > 0 && <p className="dkbeyond">Total non prévu ce mois, dépassements compris : <b>{format(b.total, v.currency)}</b></p>}
    {b.over.length > 0 && <details open><summary>Au-delà du prévu : {format(b.excess, v.currency)}</summary>{b.over.map((o) => <button className="dkshortcut" key={o.categoryId} onClick={() => go('journal', { categoryId: o.categoryId, paidIn: month })}><CategoryIcon doc={doc} id={o.categoryId} /><span>{name(o.categoryId)}</span><b>{format(o.amount, v.currency)}</b></button>)}</details>}
    {v.unplanned.length > 0 && <details><summary>Dépenses non prévues : {format(b.extra, v.currency)}</summary>{v.unplanned.map((u) => <button className="dkshortcut" key={u.id} onClick={() => go('journal', { categoryId: u.categoryId, paidIn: month })}><CategoryIcon doc={doc} id={u.categoryId} /><span>{u.title}</span><b>{format(u.amount, v.currency)}</b></button>)}<small>Déjà inclus dans les dépenses du mois.</small></details>}</section>
}

function Notes() {
  const { doc, month, mutate, session } = useApp(), saved = doc.monthNotes?.[month] ?? ''
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const text = draft?.text ?? saved
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft || busy || (!text.trim() && saved && !await confirmed('Effacer les notes de ce mois ?', 'Effacer', true))) return
    setBusy(true)
    const why = await mutate((d) => {
      if ((d.monthNotes?.[month] ?? '') !== draft.base) throw new Error('Ces notes ont changé sur un autre appareil. Copiez votre texte, annulez, puis reprenez.')
      const { [month]: _old, ...rest } = d.monthNotes ?? {}
      return { ...d, monthNotes: text.trim() ? { ...rest, [month]: text.trim() } : rest }
    }, text.trim() ? 'Notes enregistrées.' : 'Notes effacées.')
    setBusy(false); setError(why ? Object.values(why)[0]! : '')
    if (!why) setDraft(null)
  }
  return <details className="dknote"><summary>Notes du mois <small>{saved ? 'Voir ou modifier' : 'Ajouter une note'}</small></summary>
    <form onSubmit={send}><label>Note libre · {showMonth(month)}<textarea rows={3} maxLength={2000} value={text} placeholder="Ex. Demander le reçu de la pharmacie." onChange={(e) => setDraft({ text: e.target.value, base: draft?.base ?? saved })} /></label>
      <small>Sans effet sur les calculs.{session.shared && ' Visible par les membres du foyer.'}</small>{error && <p role="alert" className="error">{error}</p>}
      <span className="actions"><button className="cta small" disabled={busy || !draft || text === saved}>Enregistrer</button>{draft && <button type="button" className="soft" onClick={() => { setDraft(null); setError('') }}>Annuler</button>}</span></form></details>
}
