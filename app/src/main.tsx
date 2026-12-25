import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeftRight, ChartColumn, ChevronLeft, ChevronRight, Coins, House, LockKeyhole, Menu, Plus, ReceiptText, Settings2, Tags, Target, Wallet, Landmark, BanknoteArrowDown, type LucideIcon } from 'lucide-react'
import logo from './assets/logo.png'
import './styles.css'
import { LABEL, CURRENCIES } from './domain/money'
import { addMonths, monthOf, showMonth, todayIn } from './domain/dates'
import { setSettings } from './domain/commands'
import { emptyDoc } from './domain/defaults'
import { demoDoc } from './domain/demo'
import type { Filters } from './domain/journal'
import type { Doc } from './domain/types'
import { ConflictError, DemoSession, exists, Session, type Store } from './services/vault'
import { installable } from './services/install'
import { AddMenu } from './ui/forms'
import { Home } from './ui/home'
import { Incomes } from './ui/income'
import { Sheet, Text } from './ui/kit'
import { Projects } from './ui/projects'
import { Categories, Currencies, PASS_MIN, SettingsScreen, VERSION } from './ui/settings'
import { Ctx, errorsOf, useApp, type App, type View } from './ui/state'
import { Accounts, BudgetScreen, Charges, Journal, Reports } from './ui/views'

const APP = 'Gestion Douk family'
const NAV: { group: string; items: [View, string, LucideIcon][] }[] = [
  { group: 'Au quotidien', items: [['accueil', 'Accueil', House], ['journal', 'Opérations', ArrowLeftRight], ['revenus', 'Salaires et revenus', BanknoteArrowDown], ['charges', 'Factures et échéances', ReceiptText], ['budget', 'Budget', Wallet]] },
  { group: 'Patrimoine et suivi', items: [['comptes', 'Comptes', Landmark], ['projets', 'Épargne et projets', Target], ['bilan', 'Bilan', ChartColumn]] },
  { group: 'Configuration', items: [['devises', 'Devises et taux', Coins], ['categories', 'Catégories', Tags], ['reglages', 'Réglages', Settings2]] },
]
const ITEMS = NAV.flatMap((g) => g.items), BOTTOM: View[] = ['accueil', 'journal', 'budget']
const TITLES = Object.fromEntries(ITEMS.map(([v, l]) => [v, l])) as Record<View, string>
const SCREENS: Record<View, () => React.ReactNode> = { accueil: Home, journal: Journal, revenus: Incomes, charges: Charges, budget: BudgetScreen, comptes: Accounts, projets: Projects, bilan: Reports, devises: Currencies, categories: Categories, reglages: SettingsScreen }
const MONTHLY: View[] = ['accueil', 'journal', 'revenus', 'charges', 'budget', 'bilan']
installable()

function Root() {
  const [state, setState] = useState<'chargement' | 'nouveau' | 'verrouille' | 'indisponible'>('chargement')
  const [open, setOpen] = useState<{ session: Store; doc: Doc } | null>(null)
  const check = useCallback(() => {
    setOpen(null)
    if (!globalThis.crypto?.subtle) return setState('indisponible')
    exists().then((e) => setState(e ? 'verrouille' : 'nouveau'), () => setState('indisponible'))
  }, [])
  useEffect(check, [check])
  return open ? <Main session={open.session} first={open.doc} lock={check} /> : <Gate state={state} enter={setOpen} />
}

function Gate({ state, enter }: { state: string; enter: (x: { session: Store; doc: Doc }) => void }) {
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
  return <main className="entry"><div className="brand"><img src={logo} alt="" />{APP}</div>
    <section className="safe"><form onSubmit={submit} noValidate>
      <h1>{fresh ? 'Créer le budget du foyer' : 'Bon retour'}</h1>
      {state === 'chargement' ? <p>Ouverture…</p> : state === 'indisponible' ? <p role="alert" className="error">Ce navigateur bloque le stockage ou le chiffrement. Ouvrez l’application en HTTPS, hors navigation privée.</p> : <>
        <p>{fresh ? 'Vos données sont chiffrées sur cet appareil avec votre phrase secrète. Il n’existe aucun moyen de la récupérer : notez-la en lieu sûr.' : 'Saisissez votre phrase secrète.'}</p>
        <Text label="Phrase secrète" name="a" type="password" auto={fresh ? 'new-password' : 'current-password'} value={a} set={setA} errors={errors} max={200} />
        {fresh && <Text label="Confirmer" name="b" type="password" auto="new-password" value={b} set={setB} errors={errors} max={200} />}
        <button className="cta wide" disabled={busy}>{busy ? 'Vérification…' : fresh ? 'Créer' : 'Déverrouiller'}</button></>}
    </form>
      <div className="try"><button className="soft wide" onClick={() => { const doc = demoDoc(todayIn('Africa/Abidjan')); enter({ session: new DemoSession(doc), doc }) }}>Découvrir avec des données d’exemple</button>
        <p>Foyer fictif : rien n’est enregistré{state === 'verrouille' ? ' et votre budget n’est pas touché' : ''}.</p></div></section>
    <p className="version">{APP}, {VERSION}</p></main>
}

function Main({ session, first, lock }: { session: Store; first: Doc; lock: () => void }) {
  const [doc, setDoc] = useState(first), [view, setView] = useState<View>('accueil'), [filters, setFilters] = useState<Filters>({}), [visit, setVisit] = useState(0), [form, setForm] = useState<React.ReactNode>(null), [text, setText] = useState('')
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
  const go: App['go'] = (v, f = {}) => { setFilters(f); setView(v); setVisit((n) => n + 1); setForm(null); window.scrollTo(0, 0) }
  const app: App = { doc, today, month, view, filters, setMonth, go, mutate, show: setForm, close: () => setForm(null), toast: setText, lock, session }
  const Screen = SCREENS[view], add = () => setForm(<AddMenu />)
  const link = ([v, l, Icon]: [View, string, LucideIcon], short = l) => <button key={v} className={view === v ? 'active' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}><Icon /><span>{short}</span></button>
  const currency = <div className="money" role="group" aria-label="Afficher les totaux en">{CURRENCIES.map((c) => <button key={c} aria-pressed={doc.settings.displayCurrency === c} onClick={() => doc.settings.displayCurrency !== c && void mutate((d) => setSettings(d, { displayCurrency: c }), `Totaux affichés en ${LABEL[c]}. Vos opérations ne changent pas.`)}>{LABEL[c]}</button>)}</div>
  return <Ctx.Provider value={app}>
    <nav className="side" aria-label="Navigation principale"><div className="brand"><img src={logo} alt="" /><span>{APP}</span></div>
      {NAV.map((g) => <div key={g.group}><p>{g.group}</p>{g.items.map((x) => link(x))}</div>)}<small>{VERSION.replace('v', 'V')}</small></nav>
    <div className="page"><header><div className="brand"><img src={logo} alt="" /><span>{APP}</span></div>{currency}<button className="icon locknow" aria-label={session.demo ? 'Quitter la découverte' : 'Verrouiller'} onClick={lock}><LockKeyhole /></button></header>
      {session.demo && <div className="demo" role="note"><span><b>Données d’exemple.</b> Rien n’est enregistré.</span><button onClick={lock}>Quitter</button></div>}
      <main><div className="top"><h1>{TITLES[view]}</h1><div className="controls">
        {MONTHLY.includes(view) && <div className="date"><button className="icon" aria-label="Mois précédent" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft /></button><button className="now" aria-live="polite" title="Revenir au mois en cours" onClick={() => setMonth(monthOf(today))}>{showMonth(month)}</button><button className="icon" aria-label="Mois suivant" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight /></button></div>}
        <button className="cta add" onClick={add}><Plus />Ajouter</button></div></div>
        <Screen key={visit} /></main></div>
    <nav className="tabs" aria-label="Navigation du téléphone">{ITEMS.filter(([v]) => BOTTOM.slice(0, 2).includes(v)).map((x) => link(x))}<button className="add plus" aria-label="Ajouter" onClick={add}><Plus /></button>{ITEMS.filter(([v]) => v === 'budget').map((x) => link(x))}
      <button className={BOTTOM.includes(view) ? '' : 'active'} onClick={() => setForm(<MenuSheet />)}><Menu /><span>Menu</span></button></nav>
    {form}
    <div className="toast" role="status" aria-live="polite">{text && <span>{text}</span>}</div>
  </Ctx.Provider>
}
function MenuSheet() {
  const { go, view, lock, session } = useApp()
  return <Sheet title="Menu" dirty={false}><div className="menu grid2 all">{ITEMS.filter(([v]) => !BOTTOM.includes(v)).map(([v, l, Icon]) => <button type="button" key={v} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}><i aria-hidden><Icon /></i><b>{l}</b></button>)}
    <button type="button" onClick={lock}><i aria-hidden><LockKeyhole /></i><b>{session.demo ? 'Quitter la découverte' : 'Verrouiller'}</b></button></div></Sheet>
}
createRoot(document.getElementById('app')!).render(<Root />)
