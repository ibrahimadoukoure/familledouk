import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { BookOpen, ChartColumn, ChevronLeft, ChevronRight, House, LockKeyhole, PiggyBank, Plus, ReceiptText, Settings2, Wallet } from 'lucide-react'
import logo from './assets/logo.png'
import './styles.css'
import { addMonths, monthOf, showMonth, todayIn } from './domain/dates'
import { emptyDoc } from './domain/defaults'
import type { Doc } from './domain/types'
import { ConflictError, exists, Session } from './services/vault'
import { AddMenu } from './ui/forms'
import { Text } from './ui/kit'
import { PASS_MIN, SettingsScreen } from './ui/settings'
import { Ctx, errorsOf, type App, type View } from './ui/state'
import { Accounts, BudgetScreen, Charges, Home, Journal, Reports } from './ui/views'

const TABS: [View, string, typeof House][] = [['accueil', 'Accueil', House], ['journal', 'Journal', BookOpen], ['charges', 'Charges', ReceiptText], ['budget', 'Budget', Wallet], ['comptes', 'Comptes', PiggyBank], ['bilan', 'Bilan', ChartColumn]]
const TITLES: Record<View, string> = { accueil: 'Budget du foyer', journal: 'Journal', charges: 'Charges', budget: 'Budget', comptes: 'Comptes et projets', bilan: 'Bilan', reglages: 'Réglages' }

function Root() {
  const [state, setState] = useState<'chargement' | 'nouveau' | 'verrouille' | 'indisponible'>('chargement')
  const [open, setOpen] = useState<{ session: Session; doc: Doc } | null>(null)
  const check = useCallback(() => {
    setOpen(null)
    if (!globalThis.crypto?.subtle) return setState('indisponible')
    exists().then((e) => setState(e ? 'verrouille' : 'nouveau'), () => setState('indisponible'))
  }, [])
  useEffect(check, [check])
  return open ? <Main session={open.session} first={open.doc} lock={check} /> : <Gate state={state} enter={setOpen} />
}

function Gate({ state, enter }: { state: string; enter: (x: { session: Session; doc: Doc }) => void }) {
  const [a, setA] = useState(''), [b, setB] = useState(''), [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false)
  const fresh = state === 'nouveau'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (fresh && a.trim().length < PASS_MIN) return setErrors({ a: `Choisissez au moins ${PASS_MIN} caractères, par exemple quatre mots sans lien.` })
    if (fresh && a !== b) return setErrors({ b: 'Les deux saisies diffèrent.' })
    setBusy(true); setErrors({})
    try {
      if (fresh) { const doc = emptyDoc(); enter({ session: await Session.create(a, doc), doc }) } else enter(await Session.unlock(a))
    } catch (x) { setErrors({ a: errorsOf(x)._! }); setBusy(false) }
  }
  return <main className="entry"><div className="brand"><img src={logo} alt="" />Family Finance OS</div>
    <section className="safe"><div className="scene" /><form onSubmit={submit} noValidate>
      <h1>{fresh ? 'Créer le budget du foyer' : 'Budget du foyer'}</h1>
      {state === 'chargement' ? <p>Ouverture…</p> : state === 'indisponible' ? <p role="alert" className="error">Ce navigateur bloque le stockage ou le chiffrement. Ouvrez l’application en HTTPS, hors navigation privée.</p> : <>
        <p>{fresh ? 'Vos données sont chiffrées sur cet appareil avec votre phrase secrète. Il n’existe aucun moyen de la récupérer : notez-la en lieu sûr.' : 'Saisissez votre phrase secrète.'}</p>
        <Text label="Phrase secrète" name="a" type="password" auto={fresh ? 'new-password' : 'current-password'} value={a} set={setA} errors={errors} max={200} />
        {fresh && <Text label="Confirmer" name="b" type="password" auto="new-password" value={b} set={setB} errors={errors} max={200} />}
        <button className="cta wide" disabled={busy}>{busy ? 'Vérification…' : fresh ? 'Créer' : 'Déverrouiller'}</button></>}
    </form></section></main>
}

function Main({ session, first, lock }: { session: Session; first: Doc; lock: () => void }) {
  const [doc, setDoc] = useState(first), [view, setView] = useState<View>('accueil'), [form, setForm] = useState<React.ReactNode>(null), [text, setText] = useState('')
  const current = useRef(first), writing = useRef(false)
  const zone = doc.settings.timezone
  const [today, setToday] = useState(() => todayIn(zone)), [month, setMonth] = useState(() => monthOf(todayIn(zone)))
  useEffect(() => {
    const tick = () => setToday(todayIn(zone))
    tick(); const t = setInterval(tick, 30_000)
    return () => clearInterval(t)
  }, [zone])
  useEffect(() => { if (!text) return; const t = setTimeout(() => setText(''), 4000); return () => clearTimeout(t) }, [text])

  // Verrouillage après inactivité, page masquée comprise.
  const minutes = doc.settings.lockMinutes
  useEffect(() => {
    let last = Date.now()
    const check = () => { if (Date.now() - last >= minutes * 60_000) lock() }
    const active = () => { check(); last = Date.now() }
    const hide = () => { document.body.classList.toggle('covered', document.hidden); if (!document.hidden) check() }
    const events = ['pointerdown', 'keydown', 'scroll'], t = setInterval(check, 5000)
    events.forEach((e) => document.addEventListener(e, active, true)); document.addEventListener('visibilitychange', hide)
    return () => { clearInterval(t); events.forEach((e) => document.removeEventListener(e, active, true)); document.removeEventListener('visibilitychange', hide); document.body.classList.remove('covered') }
  }, [minutes, lock])

  const mutate: App['mutate'] = async (fn, done, snapshot) => {
    if (writing.current) return { _: 'Un enregistrement est déjà en cours.' }
    writing.current = true
    try {
      const next = fn(current.current, { today: todayIn(current.current.settings.timezone), now: new Date().toISOString() })
      if (next !== current.current) { await session.save(next, snapshot); current.current = next; setDoc(next) }
      if (done) setText(done)
      return null
    } catch (e) {
      if (e instanceof ConflictError) {
        try { current.current = await session.reload(); setDoc(current.current) } catch (x) { return errorsOf(x) }
        return { _: 'Le budget a été modifié dans un autre onglet. Les données viennent d’être relues : vérifiez puis enregistrez à nouveau.' }
      }
      return errorsOf(e)
    } finally { writing.current = false }
  }
  const go = (v: View) => { setView(v); window.scrollTo(0, 0) }
  const app: App = { doc, today, month, view, setMonth, go, mutate, show: setForm, close: () => setForm(null), toast: setText, lock, session }
  const Screen = { accueil: Home, journal: Journal, charges: Charges, budget: BudgetScreen, comptes: Accounts, bilan: Reports, reglages: SettingsScreen }[view]
  return <Ctx.Provider value={app}>
    <header><nav aria-label="Navigation principale"><div className="brand"><img src={logo} alt="" /><span>Family Finance OS</span></div>
      <div className="tabs">{TABS.map(([v, l, Icon]) => <button key={v} className={view === v ? 'active' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}><Icon /><span>{l}</span></button>)}</div>
      <button className="icon" aria-label="Réglages" aria-current={view === 'reglages' ? 'page' : undefined} onClick={() => go('reglages')}><Settings2 /></button>
      <button className="icon locknow" aria-label="Verrouiller" onClick={lock}><LockKeyhole /></button></nav></header>
    <main><div className="top"><h1>{TITLES[view]}</h1>{view !== 'reglages' && <div className="controls">
      {view !== 'comptes' && <div className="date"><button className="icon" aria-label="Mois précédent" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft /></button><span aria-live="polite">{showMonth(month)}</span><button className="icon" aria-label="Mois suivant" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight /></button></div>}
      <button className="cta add" onClick={() => setForm(<AddMenu />)}><Plus />Ajouter</button></div>}</div>
      <Screen /></main>
    {form}
    <div className="toast" role="status" aria-live="polite">{text && <span>{text}</span>}</div>
  </Ctx.Provider>
}
createRoot(document.getElementById('app')!).render(<Root />)
