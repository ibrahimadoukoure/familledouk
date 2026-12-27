/** Assistant du foyer : écrire, dicter ou photographier une dépense, et interroger son budget. Une phrase attend toujours une validation ; un reçu lu sans aucun doute est rangé seul, puis reste corrigeable. */
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Camera, Check, Image, MessageCircleQuestion, Mic, Square } from 'lucide-react'
import { format, LABEL, parseAmount, toInput, type Currency } from '../domain/money'
import { lastDay, monthOf, showDate } from '../domain/dates'
import { live } from '../domain/engine'
import { reply, type Draft, type Talk } from '../domain/assistant'
import { envelopeOf, lineOf, quickPay, quickUndo, undoBatch } from '../domain/quick'
import { planReceipt, savePart, type Kept, type Scan } from '../domain/scan'
import { setSettings } from '../domain/commands'
import { recall, remember } from '../services/remember'
import { canRead, readImage } from '../services/ocr'
import { agree, agreed, canListen, listen } from '../services/voice'
import { AmountInput } from './amount'
import { ask as confirmed } from './ask'
import { DossierForm } from './dossier'
import { categoryOptions } from './kit'
import { Sort } from './sort'
import { useApp } from './state'

const CHIPS = ['Mon solde', 'Reste à payer', 'Prévision fin de mois', 'Compare les dépenses', 'Anomalies', 'Principaux postes']
interface Exchange { q: string; month: string; before: Talk | null }
type Pending = Draft & { from: 'texte' | 'reçu'; others?: number[]; note?: string; account?: string; doubts?: string[]
  /** Marque de la saisie que celle-ci remplacera. */
  was?: string }

export function Assistant({ account }: { account: string }) {
  const { doc, month, today, mutate, toast, show, session } = useApp(), home = doc.settings.displayCurrency, unit = LABEL[home]
  const [text, setText] = useState(''), [log, setLog] = useState<Exchange[]>([]), [drafts, setDrafts] = useState<Pending[]>([]), [note, setNote] = useState(''), [busy, setBusy] = useState('')
  const [photo, setPhoto] = useState<{ file: File; raw: string; other: Currency | null } | null>(null)
  /** Articles à classer un par un, avant l'enregistrement ou pour reprendre un reçu déjà rangé. */
  const [sorting, setSorting] = useState<{ scan: Scan; was: string[] } | null>(null)
  /** Reçu rangé seul : il reste affiché avec sa photo pour être contrôlé, corrigé ou annulé. */
  const [kept, setKept] = useState<{ parts: Kept[]; notes: string[]; scan?: Scan } | null>(null), [auto, setAuto] = useState(() => session.demo || recall('recus') !== 'manuel')
  const mic = useRef<ReturnType<typeof listen> | null>(null), alive = useRef(true), file = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null), phone = matchMedia('(pointer: coarse)').matches
  useEffect(() => { alive.current = true; return () => { alive.current = false; mic.current?.cancel() } }, [])
  // Les réponses affichées suivent le budget : elles sont recalculées dès qu'il change.
  const answers = useMemo(() => log.map((x) => ({ ...x, r: reply(doc, x.q, x.month, today, x.before) })), [log, doc, today])
  const last = answers[0]

  const send = (q: string) => {
    const said = q.trim()
    if (!said) return
    const r = reply(doc, said, month, today, last?.r.talk ?? null)
    setText(''); setNote(''); setPhoto(null); setKept(null); setSorting(null)
    if (r.drafts) { setDrafts(r.drafts.map((d) => ({ ...d, from: 'texte' }))); return }
    setDrafts([]); setLog((l) => [{ q: said, month, before: last?.r.talk ?? null }, ...l].slice(0, 8))
  }
  const speak = async () => {
    if (mic.current) return mic.current.stop()
    const lang = doc.settings.country === 'CA' ? 'fr-CA' : 'fr-FR'
    if (!agreed()) {
      if (!await confirmed('Pour transcrire votre voix, ce navigateur peut l’envoyer à son propre service (Google, Apple ou Microsoft selon l’appareil). L’application ne reçoit que le texte, ne garde aucun son et n’envoie rien de votre budget.\n\nAutoriser la dictée sur cet appareil ?', 'Autoriser')) return
      agree(true)
    }
    try {
      setNote(''); setBusy('écoute')
      const l = listen(lang, (t) => alive.current && setText(t))
      mic.current = l
      const said = await l.text
      if (alive.current && said) send(said)
    } catch (e) { if (alive.current) setNote(e instanceof Error ? e.message : 'La dictée n’a pas démarré.') } finally { mic.current = null; if (alive.current) setBusy('') }
  }
  const toReview = (s: Scan): Pending[] => s.parts.map((p, i) => ({ label: p.label, amount: p.amount > 0 && s.receipt.amount && !s.damaged ? toInput(p.amount, home) : '', categoryId: p.categoryId, learned: p.learned, date: s.date, from: 'reçu', note: p.note, account: s.accountId, ...(i ? {} : { others: s.parts.length > 1 ? [] : s.receipt.others, doubts: auto ? s.doubts : [] }) }))
  const review = (s: Scan) => (s.articles.length && new Set(s.articles.map((a) => a.categoryId)).size > 1 ? setSorting({ scan: auto ? s : { ...s, doubts: [] }, was: [] }) : setDrafts(toReview(s)))
  const arrange = async (raw: string, currency: Currency, f: File) => {
    let s = planReceipt(doc, raw, currency, today, account)
    // Seconde lecture seulement si elle peut suffire : aucun autre doute ne retient ce reçu.
    if (auto && s.again && s.doubts.length === 1) {
      const second = await readImage(f, (x) => alive.current && setBusy(x), true)
      if (!alive.current) return
      s = planReceipt(doc, raw, currency, today, account, second)
    }
    if (!auto || s.doubts.length) return review(s)
    const parts = s.parts.map((p): Kept => ({ ...p, batch: crypto.randomUUID(), date: s.date, accountId: s.accountId }))
    const why = await mutate((d, k) => { if (d !== doc) throw new Error('Le budget vient de changer. Vérifiez ce reçu avant de l’enregistrer.'); return parts.reduce((x, p) => savePart(x, p, k), d) }, `Reçu rangé : ${parts.map((p) => `${name(p.categoryId)} ${format(p.amount, home)}`).join(', ')}.`)
    if (why) { setNote(Object.values(why)[0]!); review(s) } else setKept({ parts, notes: s.notes, scan: s })
  }
  const name = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? ''
  const cancel = async (p: Kept) => {
    if (!await confirmed(`Annuler ${format(p.amount, home)} pour ${name(p.categoryId)} ?`, 'Annuler la saisie', true)) return
    const why = await mutate((d, k) => undoBatch(d, p.batch, k), `${p.label} : saisie annulée.`)
    if (why) setNote(Object.values(why)[0]!)
    drop(p.batch)
  }
  const drop = (batch: string) => setKept((k) => { const parts = k?.parts.filter((x) => x.batch !== batch) ?? []; if (!parts.length) setPhoto(null); return parts.length ? { parts, notes: k!.notes } : null })
  const correct = (p: Kept) => { setKept((k) => (k && k.parts.length > 1 ? { notes: k.notes, parts: k.parts.filter((x) => x.batch !== p.batch) } : null)); setDrafts([{ label: p.label, amount: toInput(p.amount, home), categoryId: p.categoryId, learned: false, date: p.date, from: 'reçu', note: p.note, account: p.accountId, was: p.batch }]) }
  const scan = async (f: File | undefined) => {
    if (!f) return
    setNote(''); setDrafts([]); setPhoto(null); setKept(null); setSorting(null); setBusy('Préparation de l’image')
    try {
      const raw = await readImage(f, (s) => alive.current && setBusy(s))
      if (!alive.current) return
      const { receipt: r } = planReceipt(doc, raw, home, today, account)
      if (!r.amount && !r.others.length) { setNote('Aucun montant lisible sur cette photo. Reprenez-la bien à plat, sans ombre, ou écrivez la dépense.'); return }
      setPhoto({ file: f, raw, other: r.currency && r.currency !== home ? r.currency : null })
      if (!r.currency || r.currency === home) await arrange(raw, home, f)
    } catch (e) { if (alive.current) setNote(e instanceof Error ? e.message : 'La lecture a échoué.') } finally { if (alive.current) setBusy('') }
  }
  const picked = (e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; void scan(f) }
  const change = async (to: Currency) => {
    const e = await mutate((d) => setSettings(d, { displayCurrency: to }), `Totaux affichés en ${LABEL[to]}. Vos opérations ne changent pas.`)
    if (e) return setNote(Object.values(e)[0]!)
    setPhoto((p) => p && { ...p, other: null }); setDrafts([]); setSwitched(photo!.raw)
  }
  // Après un changement de devise, le reçu est relu avec le budget à jour.
  const [switched, setSwitched] = useState('')
  useEffect(() => { if (switched) { setSwitched(''); if (photo) void arrange(switched, home, photo.file).finally(() => alive.current && setBusy('')) } }, [switched, home])
  const next = () => { const rest = drafts.slice(1); setDrafts(rest); if (!rest.length && !kept) setPhoto(null) }
  const listening = busy === 'écoute'

  return <section className="dkpanel dkai" id="saisie"><h2><MessageCircleQuestion />Assistant du foyer</h2>
    <p>Notez une dépense ou posez une question. Tout se calcule sur cet appareil. {auto && canRead() ? 'Un reçu bien lu est rangé seul, chaque article dans sa catégorie ; le reste attend votre validation.' : 'Aucune dépense n’est enregistrée sans votre validation.'}</p>
    <form onSubmit={(e) => { e.preventDefault(); send(text) }}><input aria-label="Dépense ou question" placeholder={home === 'XOF' ? 'Taxi 2 500 et courses 15 000' : 'Café 4,50 et métro 3,75'} value={text} maxLength={360} autoComplete="off" onChange={(e) => setText(e.target.value)} /><button className="cta" disabled={!!busy || !text.trim()}>Valider</button></form>
    <div className="dkways">
      {canListen() && <button type="button" className="soft" aria-pressed={listening} disabled={!!busy && !listening} onClick={() => void speak()}>{listening ? <Square /> : <Mic />}{listening ? 'Terminer' : 'Dicter'}</button>}
      {canRead() && <button type="button" id="lire-recu" className="soft" disabled={!!busy} onClick={() => (phone ? camera : file).current?.click()}><Camera />{phone ? 'Photographier un reçu' : 'Lire une photo de reçu'}</button>}
      {canRead() && phone && <button type="button" className="soft" disabled={!!busy} onClick={() => file.current?.click()}><Image />Depuis la galerie</button>}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Prendre le reçu en photo" onChange={picked} /><input ref={file} type="file" accept="image/*" hidden aria-label="Choisir la photo d’un reçu" onChange={picked} /></div>
    {canRead() && <label className="check dkauto"><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); if (!session.demo) remember('recus', e.target.checked ? '' : 'manuel') }} />Ranger seuls les reçus bien lus</label>}
    <div aria-live="polite" className="dkstate">{listening ? 'Je vous écoute. Par exemple : « taxi deux mille cinq cents ».' : busy && `${busy}…`}{note && <p className="error">{note}</p>}</div>
    {photo && <Photo file={photo.file} />}
    {photo?.other && <div className="dktip"><b>Ce reçu semble être en {LABEL[photo.other]}</b><p>L’écran affiche des montants en {unit}. Changez de devise pour l’enregistrer sans conversion.</p><span className="actions"><button className="cta small" onClick={() => void change(photo.other!)}>Passer en {LABEL[photo.other]}</button><button className="soft" onClick={() => { setPhoto({ ...photo, other: null }); review(planReceipt(doc, photo.raw, home, today, account)) }}>Rester en {unit}</button></span></div>}
    {kept && <div className="dktip dkkept" role="status"><b><Check />Reçu enregistré</b>
      {kept.parts.map((p) => <div key={p.batch}><p><b>{name(p.categoryId)} : {format(p.amount, home)}</b><small>{p.label} · {showDate(p.date)} · {doc.accounts.find((a) => a.id === p.accountId)?.name}</small></p>
        <span className="actions"><button className="soft" onClick={() => correct(p)}>Corriger</button><button className="soft quiet" onClick={() => void cancel(p)}>Annuler</button></span></div>)}
      {kept.notes.map((x) => <small key={x}>{x}</small>)}
      {!!kept.scan?.articles.length && <button className="soft" onClick={() => { setSorting({ scan: kept.scan!, was: kept.parts.map((p) => p.batch) }); setKept(null) }}>Voir les {kept.scan.articles.length} articles et leurs catégories</button>}
      <button className="cta small" onClick={() => { setKept(null); if (!drafts.length) setPhoto(null) }}>C’est bon</button></div>}
    {sorting && <Sort scan={sorting.scan} was={sorting.was} single={sorting.was.length ? undefined : () => { setDrafts(toReview(sorting.scan)); setSorting(null) }}
      done={(parts) => { setSorting(null); setKept({ parts, notes: [] }) }} cancel={() => { setSorting(null); setPhoto(null) }} />}
    {drafts[0] && <Review key={`${drafts.length}|${drafts[0].label}|${drafts[0].amount}`} draft={drafts[0]} left={drafts.length} account={account} skip={next} done={next} mutate={mutate} toast={toast} />}
    {!drafts.length && !photo && <>
      {last && <div className="dktip" aria-live="polite"><small>{last.q}</small><b>{last.r.head}</b>{last.r.items.map((x, i) => <p key={i}>{x}</p>)}{last.r.foot && <small>{last.r.foot}</small>}
        {last.r.beyond && <button className="soft" onClick={() => show(<DossierForm question={last.q} />)}>Préparer un dossier pour une IA</button>}
        {last.r.talk && ['spent', 'compare', 'top', 'income', 'salary', 'balance'].includes(last.r.talk.mode) && last.r.talk.months.length === 1 && <span className="actions"><button className="soft" onClick={() => send('Et le mois dernier ?')}>Et le mois dernier ?</button></span>}</div>}
      <div className="dkpills">{CHIPS.map((q) => <button key={q} onClick={() => send(q)}>{q}</button>)}</div>
      {answers.length > 1 && <details><summary>Questions précédentes ({answers.length - 1})</summary>{answers.slice(1).map((x, i) => <div className="dktip" key={i}><small>{x.q}</small><b>{x.r.head}</b>{x.r.items.map((y, j) => <p key={j}>{y}</p>)}</div>)}<button className="soft quiet" onClick={() => setLog([])}>Effacer</button></details>}
      <details><summary>Que puis-je demander ?</summary><p>Un poste ou une période : « Combien pour la santé depuis septembre ? ». Une projection : « Combien de temps pour épargner 2 000 000 ? », « Si les revenus baissent de 20 % ? », « Combien de mois peut-on tenir sans revenus ? ». Un achat : « Puis-je dépenser 50 000 en loisirs ? ».</p>
        <p>Pour une question ouverte, qui demande un raisonnement général, préparez un dossier anonyme à soumettre à l’IA de votre choix.</p><button className="soft" onClick={() => show(<DossierForm question="" />)}>Question complexe : préparer un dossier</button></details></>}
  </section>
}

function Photo({ file }: { file: File }) {
  const ref = useRef<HTMLCanvasElement>(null), [big, setBig] = useState(false)
  useEffect(() => {
    let on = true
    void createImageBitmap(file).then((b) => { const c = ref.current; if (on && c) { const s = Math.min(1, 1400 / Math.max(b.width, b.height)); c.width = Math.round(b.width * s); c.height = Math.round(b.height * s); c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height) } b.close() })
    return () => { on = false }
  }, [file])
  return <figure className={'dkphoto' + (big ? ' big' : '')}><button type="button" aria-expanded={big} aria-label={big ? 'Réduire la photo du reçu' : 'Agrandir la photo du reçu'} onClick={() => setBig(!big)}><canvas ref={ref} role="img" aria-label="Photo du reçu" /></button><figcaption>Touchez pour {big ? 'réduire' : 'agrandir'}. La photo reste sur l’appareil et sera oubliée.</figcaption></figure>
}

function Review({ draft, left, account, skip, done, mutate, toast }: { draft: Pending; left: number; account: string; skip: () => void; done: () => void } & Pick<ReturnType<typeof useApp>, 'mutate' | 'toast'>) {
  const { doc, today } = useApp(), c = doc.settings.displayCurrency, [x, setX] = useState(draft), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const accounts = live(doc.accounts).filter((a) => !a.archived && a.currency === c && ['banque', 'especes', 'mobile'].includes(a.type) && a.openingDate <= x.date), [chosen, setChosen] = useState(draft.account || account)
  const from = accounts.find((a) => a.id === chosen) ?? accounts[0], n = parseAmount(x.amount, c), month = monthOf(x.date)
  const twin = !!x.categoryId && live(doc.entries).some((e) => e.currency === c && e.categoryId === x.categoryId && e.payments.some((p) => p.date === x.date && p.amount === n && (!draft.was || p.quick !== draft.was)))
  const set = (p: Partial<Pending>) => { setX({ ...x, ...p }); setError('') }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!x.label.trim()) return setError('Indiquez un intitulé.')
    if (!n || n < 0) return setError(c === 'CAD' ? 'Montant illisible. Exemple : 85,25.' : 'Montant illisible. Le FCFA s’écrit sans décimale, par exemple 12 500.')
    if (!x.categoryId) return setError('Choisissez le poste.')
    if (!x.date || x.date > today) return setError('La date du paiement ne peut pas être à venir.')
    if (!from) return setError(`Aucun compte en ${LABEL[c]} n’était ouvert à cette date.`)
    let base = doc
    try { if (draft.was) base = undoBatch(doc, draft.was, { today, now: new Date().toISOString() }) } catch (e) { return setError(e instanceof Error ? e.message : 'Cette saisie a changé.') }
    const own = lineOf(base, x.categoryId, month, today), line = envelopeOf(base, x.categoryId, month, today), warn = [twin && 'Une dépense identique existe déjà à cette date.', line.planned > 0 && n > line.left && `Ce montant dépasse ce qui reste pour ${line.name} (${format(Math.max(0, line.left), c)}).`].filter(Boolean).join('\n')
    if (warn && !await confirmed(warn, 'Enregistrer quand même')) return
    setBusy(true)
    const batch = crypto.randomUUID()
    const why = await mutate((d, k) => draft.from === 'reçu' ? savePart(d, { label: x.label, amount: n, categoryId: x.categoryId, learned: false, note: draft.note ?? '', batch, date: x.date, accountId: from.id }, k, draft.was)
      : quickPay(d, lineOf(d, x.categoryId, month, today), { month, amount: n, accountId: from.id, date: x.date, detail: x.label }, k), `${own.name} : ${format(n, c)} ${draft.was ? 'corrigés' : 'enregistrés'} sur ${from.name}.`, undefined,
      draft.was ? undefined : () => void mutate((d, k) => draft.from === 'reçu' ? undoBatch(d, batch, k) : quickUndo(d, lineOf(d, x.categoryId, month, today), month, k), `${own.name} : saisie annulée.`))
    setBusy(false)
    if (why) { const m = Object.values(why)[0]!; setError(m); toast(m) } else done()
  }
  return <form className="dkreview" onSubmit={submit} noValidate><h3>{draft.was ? 'Corriger cette dépense' : left > 1 ? `À vérifier : ${left} dépenses` : 'À vérifier avant d’enregistrer'}</h3>
    {!!draft.doubts?.length && <p className="note wide">Non enregistré seul : {draft.doubts.join(' ; ')}.</p>}
    <label className="wide">Intitulé<input value={x.label} maxLength={100} onChange={(e) => set({ label: e.target.value })} /></label>
    <label>Montant en {LABEL[c]}<AmountInput currency={c} value={x.amount} set={(amount) => set({ amount })} aria-invalid={!!error && !n} /></label>
    <label>Date<input type="date" value={x.date} max={today} onChange={(e) => set({ date: e.target.value })} /></label>
    {!!draft.others?.length && <div className="dkpills wide" role="group" aria-label="Autres montants lus sur le reçu"><small>Autres montants lus :</small>{draft.others.map((o) => <button type="button" key={o} onClick={() => set({ amount: toInput(o, c) })}>{format(o, c)}</button>)}</div>}
    <label>Poste<select value={x.categoryId} onChange={(e) => set({ categoryId: e.target.value, learned: false })}><option value="">Choisir…</option>{categoryOptions(doc, 'depense')}</select></label>
    <label>Compte<select value={from?.id ?? ''} onChange={(e) => setChosen(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
    <small className="wide">{[x.categoryId ? (x.learned ? 'Poste proposé d’après vos saisies précédentes.' : '') : 'Poste non reconnu.', month !== monthOf(today) && x.date ? `Cette dépense sera rangée en ${showDate(lastDay(month)).slice(3)}.` : '', draft.from === 'reçu' ? 'Comparez le montant et la date avec la photo.' : ''].filter(Boolean).join(' ')}</small>
    {error && <p role="alert" className="error wide">{error}</p>}
    <span className="actions wide"><button className="cta small" disabled={busy}>Enregistrer{n && n > 0 ? ` ${format(n, c)}` : ''}</button><button type="button" className="soft" disabled={busy} onClick={skip}>{draft.was ? 'Garder sans changer' : left > 1 ? 'Ignorer celle-ci' : 'Annuler'}</button></span></form>
}
