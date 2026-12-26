/** « Mon mois » : l'essentiel à cocher, à noter et à demander, sans quitter l'écran. */
import { useMemo, useState, type FormEvent } from 'react'
import { Check, ChevronRight, ListPlus, Plus } from 'lucide-react'
import { format, LABEL, parseAmount, toInput } from '../domain/money'
import { lastDay, monthOf, showMonth } from '../domain/dates'
import { live } from '../domain/engine'
import { answer, detailIn } from '../domain/assistant'
import { lastQuick, payDay, quickExtra, quickPay, quickUndo, quickView, type QuickLine } from '../domain/quick'
import { setSettings, type Clock } from '../domain/commands'
import type { Doc, Errors } from '../domain/types'
import { AmountInput } from './amount'
import { ask as confirmed } from './ask'
import { Devices } from './devices'
import { Explorer } from './explorer'
import { Steps } from './home'
import { CategoryIcon } from './icons'
import { categoryOptions } from './kit'
import { useApp, type View } from './state'

const FILTERS = ['Tout', 'À régler', 'Terminés'] as const
const QUESTIONS = ['Reste à payer', 'Mon solde', 'Analyse', 'Épargne prévue']
const LINKS: [View, string][] = [['journal', 'Voir les opérations'], ['projets', 'Épargne et projets'], ['comptes', 'Comptes et placements'], ['accueil', 'Vue détaillée'], ['reglages', 'Sauvegardes et réglages']]
const stateOf = (l: QuickLine) => l.planned <= 0 ? 'Sans montant prévu' : l.left < 0 ? null : l.left === 0 ? (l.kind === 'revenu' ? 'Reçu' : l.fixed ? 'Réglé' : 'Enveloppe utilisée') : l.kind === 'revenu' ? 'À recevoir' : l.fixed ? 'À régler' : 'Disponible'

export function Simple() {
  const { doc, month, today, mutate, toast, show, go, session } = useApp()
  const v = useMemo(() => quickView(doc, month, today), [doc, month, today]), f = (n: number) => format(n, v.currency), unit = LABEL[v.currency]
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('Tout'), [account, setAccount] = useState(''), [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(''), [amount, setAmount] = useState(''), [date, setDate] = useState(payDay(month, today)), [error, setError] = useState('')
  const [ask, setAsk] = useState(''), [question, setQuestion] = useState('')
  // Changer de mois referme la ligne ouverte : sa date et son montant appartenaient au mois quitté.
  const [seen, setSeen] = useState(month)
  if (seen !== month) { setSeen(month); setOpen(''); setAmount(''); setDate(payDay(month, today)); setError('') }
  if (!live(doc.accounts).length) return <Steps />
  const future = month > monthOf(today), from = v.accounts.find((a) => a.id === account) ?? v.accounts[0], blocked = busy || future || !from
  const covered = v.lines.filter((l) => l.planned > 0 && l.left <= 0).length, counted = v.lines.filter((l) => l.planned > 0).length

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
  const pay = async (l: QuickLine, n: number, on = payDay(month, today), detail = '') => {
    if (l.kind === 'depense' && l.planned > 0 && n > l.left && !await confirmed(`${l.name} : ${f(n)} dépasse ce qui reste (${f(Math.max(0, l.left))}).`, 'Enregistrer quand même')) return null
    return run((d, c) => quickPay(d, l, { month, amount: n, accountId: from!.id, date: on, detail }, c), `${l.name} : ${f(n)} ${l.kind === 'revenu' ? 'reçus' : 'enregistrés'} sur ${from!.name}.`,
      () => void mutate((d, c) => quickUndo(d, l, month, c), `${l.name} : saisie annulée.`))
  }
  const undo = async (l: QuickLine) => {
    const last = lastQuick(doc, l, month)
    if (!last) { toast('Ce poste a été réglé depuis les opérations. Corrigez-le à cet endroit.'); return go('journal', { categoryId: l.categoryId, paidIn: month, ...(l.memberId ? { memberId: l.memberId } : {}) }) }
    if (await confirmed(`Annuler la saisie de ${f(last.amount)} pour ${l.name} ?`, 'Annuler la saisie', true)) void run((d, c) => quickUndo(d, l, month, c), `${l.name} : saisie annulée.`)
  }
  const toggle = (l: QuickLine) => { setOpen(open === l.id ? '' : l.id); setAmount(l.left > 0 ? toInput(l.left, v.currency) : ''); setDate(payDay(month, today)); setError('') }
  const submit = (l: QuickLine) => (e: FormEvent) => {
    e.preventDefault()
    const n = parseAmount(amount, v.currency)
    if (!n || n < 0) return setError(v.currency === 'CAD' ? 'Montant illisible. Exemple : 85,25.' : 'Montant illisible. Le FCFA s’écrit sans décimale, par exemple 12 500.')
    void pay(l, n, date)
  }

  const row = (l: QuickLine) => {
    const done = l.planned > 0 && l.left <= 0, share = l.planned > 0 ? Math.min(100, Math.round((l.paid * 100) / l.planned)) : 0
    return <div className={'dkline' + (done ? ' ok' : '')} key={l.id}>
      <div className="dkrow">
        {l.planned > 0 ? <button className="dkcheck" role="checkbox" aria-checked={done} aria-label={`${done ? 'Annuler' : l.kind === 'revenu' ? 'Marquer reçu' : 'Marquer réglé'} : ${l.name}`} disabled={blocked} onClick={() => void (done ? undo(l) : pay(l, l.left))}><i>{done && <Check />}</i></button>
          : <button className="dkcheck" aria-label={`Ajouter une dépense : ${l.name}`} disabled={blocked} onClick={() => toggle(l)}><i><Plus /></i></button>}
        <button className="dkname" aria-expanded={open === l.id} onClick={() => toggle(l)}>
          <span><strong>{l.name}</strong><b>{l.planned > 0 ? f(l.left > 0 ? l.left : l.planned) : 'Ajouter'}</b></span>
          {l.planned > 0 && l.paid > 0 && !done && <i className="dkgauge" aria-hidden><i style={{ width: share + '%' }} /></i>}
          <small className={l.left < 0 && l.planned > 0 && l.kind === 'depense' ? 'error' : ''}>{l.paid > 0 && `${f(l.paid)} ${l.kind === 'revenu' ? 'reçus' : 'payés'} · `}{stateOf(l) ?? (l.kind === 'revenu' ? `${f(-l.left)} de plus que prévu` : `Dépassement de ${f(-l.left)}`)}</small></button>
      </div>
      {open === l.id && <form className="dkedit" onSubmit={submit(l)} noValidate>
        <label>Montant en {unit}<AmountInput autoFocus currency={v.currency} value={amount} aria-invalid={!!error} onFocus={(e) => e.target.select()} set={(t) => { setAmount(t); setError('') }} /></label>
        <label>Date<input type="date" value={date} min={month + '-01'} max={month === monthOf(today) ? today : lastDay(month)} onChange={(e) => setDate(e.target.value)} /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <span className="actions"><button className="cta small" disabled={blocked}>{l.kind === 'revenu' ? 'Encaisser' : 'Payer'}</button>
          {l.paid > 0 && <button type="button" className="soft" onClick={() => void undo(l)}>Annuler la dernière saisie</button>}
          <button type="button" className="soft quiet" onClick={() => go('journal', { categoryId: l.categoryId, paidIn: month, ...(l.memberId ? { memberId: l.memberId } : {}) })}>Opérations</button></span></form>}
    </div>
  }
  const groups: [string, QuickLine[]][] = [['Salaires', v.salaries], ['Charges fixes', v.lines.filter((l) => l.fixed)], ['Dépenses variables', v.lines.filter((l) => !l.fixed)]]
  const keep = (l: QuickLine) => filter === 'Tout' || (filter === 'Terminés' ? l.planned > 0 && l.left <= 0 : l.left > 0)
  const shown = groups.map(([t, l]) => [t, l.filter(keep)] as const).filter(([, l]) => l.length)
  const reply = answer(doc, v, question)
  const book = async (categoryId: string, name: string, n: number, detail: string) => {
    const line = v.lines.find((l) => l.id === categoryId) ?? { id: categoryId, kind: 'depense' as const, name, categoryId, fixed: false, planned: 0, paid: 0, left: 0 }
    if (from && !(await pay(line, n, payDay(month, today), detail))) { setAsk(''); setQuestion('') }
  }

  return <div className="dk"><Steps />
    <section className="dkhero">
      <div><small>Solde du mois · {unit}</small><h2>{f(v.balance)}</h2><span>Entrées {f(v.received)} · Dépenses {f(v.spent)}{v.transfers !== 0 && ` · Virements nets ${f(v.transfers)}`}</span></div>
      <div><small>Reste prévu après dépenses</small><b>{v.forecast === null ? 'À définir' : f(v.forecast)}</b><span>{v.forecast === null ? 'Aucun budget pour ce mois.' : `Budget ${f(v.planned)} · ${covered}/${counted} postes couverts`}</span>
        {counted > 0 && <i className="dkgauge" role="img" aria-label={`${covered} postes couverts sur ${counted}`}><i style={{ width: `${(covered * 100) / counted}%` }} /></i>}</div>
    </section>
    <div className="dkpills dkjump">{([['saisie', 'Saisie rapide'], ['graphique', 'Graphiques']] as const).map(([id, t]) => <button key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' })}>{t}</button>)}</div>
    {v.others.map((o) => <div className="note other" role="note" key={o.currency}><span>Ce mois compte aussi des montants en {LABEL[o.currency]}, absents des chiffres de cet écran : {[o.spent !== 0 && `${format(o.spent, o.currency)} de dépenses`, o.received !== 0 && `${format(o.received, o.currency)} de revenus`, o.planned > 0 && `${format(o.planned, o.currency)} de budget`].filter(Boolean).join(', ')}.</span>
      <span className="actions"><button className="soft" onClick={() => void mutate((d) => setSettings(d, { displayCurrency: o.currency }), `Totaux affichés en ${LABEL[o.currency]}. Vos opérations ne changent pas.`)}>Voir en {LABEL[o.currency]}</button><button className="soft" onClick={() => go('accueil')}>Tout réunir en Vue détaillée</button></span></div>)}
    <div className="dkcols"><div>
      <section className="dkpanel" id="cocher">
        <div className="sub"><h2>À cocher</h2><button className="soft" onClick={() => go('budget')}>Modifier le budget</button></div>
        <p>{future ? 'Mois à venir. Les paiements seront possibles dès son premier jour.' : !from ? `Aucun compte en ${unit} ouvert à cette date. Ajoutez-en un dans Comptes, ou changez la devise affichée.` : 'Cochez pour enregistrer tout le reste. Touchez le nom pour saisir une partie ou une autre date.'}</p>
        {v.accounts.length > 1 && <label className="dkaccount">Compte utilisé<select value={from?.id} onChange={(e) => setAccount(e.target.value)}>{v.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
        {v.budget === 'repris' && <p className="note">Enveloppes reprises du dernier budget.{month >= monthOf(today) && ' La première saisie les enregistre pour ce mois.'}</p>}
        <Extra key={month} v={v} blocked={blocked} run={run} accountId={from?.id ?? ''} />
        <div className="dkpills" role="group" aria-label="Filtrer les postes">{FILTERS.map((x) => <button key={x} aria-pressed={filter === x} onClick={() => setFilter(x)}>{x}</button>)}</div>
        {shown.map(([t, l]) => <div key={t}><h3>{t}</h3>{l.map(row)}</div>)}
        {!v.budget && <button className="cta wide" onClick={() => go('budget')}>Préparer mes enveloppes</button>}
        {!shown.length && !!v.budget && <p className="empty">{filter === 'À régler' ? 'Tout est couvert pour ce mois.' : 'Rien à afficher ici.'}</p>}
        <Notes key={'n' + month} />
      </section></div>
      <div>
        <section className="dkpanel dkai" id="saisie"><h2><ListPlus />Saisie rapide et questions</h2><p>Écrivez une dépense et son montant, ou choisissez une question sur {showMonth(month).toLowerCase()}. Des règles simples répondent sur cet appareil, sans intelligence artificielle.</p>
          <div className="dkpills">{QUESTIONS.map((q) => <button key={q} aria-pressed={question === q} onClick={() => setQuestion(q)}>{q}</button>)}</div>
          <form onSubmit={(e) => { e.preventDefault(); setQuestion(ask.trim()) }}><input aria-label="Dépense ou question" placeholder="Ex. Pharmacie doliprane 5 000" value={ask} maxLength={160} onChange={(e) => setAsk(e.target.value)} /><button className="cta">Valider</button></form>
          <div className="dktip" aria-live="polite">{reply.text}
            {reply.add && <button className="cta wide" disabled={blocked} onClick={() => void book(reply.add!.categoryId, reply.add!.name, reply.add!.amount, reply.add!.detail)}>Ajouter {f(reply.add.amount)} · {reply.add.name}{reply.add.detail && ` (${reply.add.detail})`}</button>}
            {reply.choose && <div className="dkpills">{v.lines.filter((l) => !l.fixed).slice(0, 6).map((l) => <button key={l.id} disabled={blocked} onClick={() => void book(l.id, l.name, reply.choose!, detailIn(question))}>{l.name}</button>)}</div>}</div></section>
        <section className="dkpanel"><h2>Mes raccourcis</h2>{LINKS.map(([to, t]) => <button className="dkshortcut" key={to} onClick={() => go(to)}>{t}<ChevronRight /></button>)}
          {session.shared && <button className="dkshortcut" onClick={() => show(<Devices />)}>Mes appareils<ChevronRight /></button>}</section>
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
  const total = v.unplanned.reduce((s, u) => s + u.amount, 0)
  return <section className="dkextra"><label className="check"><input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); setError('') }} />Dépense non prévue</label>
    {on && <form onSubmit={send} noValidate>
      <label>Motif<input maxLength={100} placeholder="Ex. Réparation du frigo" value={x.reason} onChange={(e) => setX({ ...x, reason: e.target.value })} /></label>
      <label>Montant en {LABEL[v.currency]}<AmountInput currency={v.currency} value={x.amount} set={(amount) => setX((o) => ({ ...o, amount }))} /></label>
      <label>Catégorie<select value={id} onChange={(e) => setX({ ...x, categoryId: e.target.value })}>{categoryOptions(doc, 'depense')}</select></label>
      {error && <p role="alert" className="error">{error}</p>}<button className="cta" disabled={blocked}>Enregistrer la dépense</button></form>}
    {v.unplanned.length > 0 && <details><summary>Non prévu ce mois : {format(total, v.currency)}</summary>{v.unplanned.map((u) => <button className="dkshortcut" key={u.id} onClick={() => go('journal', { categoryId: u.categoryId, paidIn: month })}><CategoryIcon doc={doc} id={u.categoryId} /><span>{u.title}</span><b>{format(u.amount, v.currency)}</b></button>)}<small>Déjà inclus dans les dépenses du mois.</small></details>}</section>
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
