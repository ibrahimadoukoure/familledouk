import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeftRight, ChartColumn, ChevronLeft, ChevronRight, Coins, House, LockKeyhole, Menu, Plus, ReceiptText, Settings2, Tags, Target, Wallet, Landmark, BanknoteArrowDown, ListChecks, MonitorSmartphone, type LucideIcon } from 'lucide-react'
import logo from './assets/logo.png'
import './styles.css'
import { LABEL, CURRENCIES } from './domain/money'
import { addMonths, monthOf, showMonth, todayIn } from './domain/dates'
import { setSettings } from './domain/commands'
import type { Filters } from './domain/journal'
import type { Doc } from './domain/types'
import { CloudSession, LOCK_EVENT } from './services/cloud'
import { ConflictError, type Store } from './services/vault'
import { installable } from './services/install'
import { Devices } from './ui/devices'
import { AddMenu } from './ui/forms'
import { Gate } from './ui/gate'
import { Home } from './ui/home'
import { Incomes } from './ui/income'
import { Sheet } from './ui/kit'
import { Projects } from './ui/projects'
import { Categories, Currencies, SettingsScreen, VERSION } from './ui/settings'
import { Simple } from './ui/simple'
import { APP, Ctx, errorsOf, useApp, type App, type View } from './ui/state'
import { Accounts, BudgetScreen, Charges, Journal, Reports } from './ui/views'

const NAV: { group: string; items: [View, string, LucideIcon][] }[] = [
  { group: 'Au quotidien', items: [['simple', 'Mon mois', ListChecks], ['accueil', 'Vue détaillée', House], ['journal', 'Opérations', ArrowLeftRight], ['revenus', 'Salaires et revenus', BanknoteArrowDown], ['charges', 'Factures et échéances', ReceiptText], ['budget', 'Budget', Wallet]] },
  { group: 'Patrimoine et suivi', items: [['comptes', 'Comptes', Landmark], ['projets', 'Épargne et projets', Target], ['bilan', 'Bilan', ChartColumn]] },
  { group: 'Configuration', items: [['devises', 'Devises et taux', Coins], ['categories', 'Catégories', Tags], ['reglages', 'Réglages', Settings2]] },
]
const ITEMS = NAV.flatMap((g) => g.items), BOTTOM: View[] = ['simple', 'journal', 'budget']
const TITLES = Object.fromEntries(ITEMS.map(([v, l]) => [v, l])) as Record<View, string>
const SCREENS: Record<View, () => React.ReactNode> = { simple: Simple, accueil: Home, journal: Journal, revenus: Incomes, charges: Charges, budget: BudgetScreen, comptes: Accounts, projets: Projects, bilan: Reports, devises: Currencies, categories: Categories, reglages: SettingsScreen }
const MONTHLY: View[] = ['simple', 'accueil', 'journal', 'revenus', 'charges', 'budget', 'bilan']
installable()

function Root() {
  const [open, setOpen] = useState<{ session: Store; doc: Doc } | null>(null)
  const lock = useCallback(() => setOpen((o) => { if (o?.session instanceof CloudSession) o.session.end(); return null }), [])
  return open ? <Main session={open.session} first={open.doc} lock={lock} /> : <Gate enter={setOpen} />
}

function Main({ session, first, lock }: { session: Store; first: Doc; lock: () => void }) {
  const [doc, setDoc] = useState(first), [view, setView] = useState<View>('simple'), [filters, setFilters] = useState<Filters>({}), [visit, setVisit] = useState(0), [form, setForm] = useState<React.ReactNode>(null), [text, setText] = useState('')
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
        return { _: `${e.message || 'Le budget a été modifié ailleurs.'} Les données viennent d’être relues : vérifiez puis enregistrez à nouveau.` }
      }
      return errorsOf(e)
    } finally { writing.current = false }
  }
  const cloud = session instanceof CloudSession ? session : null
  const sync: App['sync'] = useCallback(async () => {
    if (!cloud) return []
    const r = await cloud.pull()
    if (r.doc) { current.current = r.doc; setDoc(r.doc) }
    return r.devices
  }, [cloud])
  const [online, setLink] = useState('')
  const typing = form !== null
  // Budget partagé : relu à l'ouverture, au retour sur la page et toutes les 20 s, jamais pendant une saisie. Le serveur refuse de toute façon une version dépassée.
  useEffect(() => {
    if (!cloud) return
    let alive = true, busy = false
    const tick = async () => {
      if (Date.now() >= cloud.expiry) return lock()
      if (busy || document.hidden || writing.current) return
      if (typing || document.activeElement?.matches('input:not([type=checkbox]),select,textarea')) return setLink('En pause pendant la saisie')
      busy = true
      try { await sync(); if (alive) setLink('À jour à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })) } catch { if (alive) setLink('Hors ligne') } finally { busy = false }
    }
    const refused = (e: Event) => { if (cloud.owns((e as CustomEvent).detail)) lock() }
    void tick(); const t = setInterval(tick, 20_000)
    document.addEventListener('visibilitychange', tick); window.addEventListener('online', tick); window.addEventListener(LOCK_EVENT, refused)
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', tick); window.removeEventListener('online', tick); window.removeEventListener(LOCK_EVENT, refused) }
  }, [cloud, sync, typing, lock])
  const go: App['go'] = (v, f = {}) => { setFilters(f); setView(v); setVisit((n) => n + 1); setForm(null); window.scrollTo(0, 0) }
  const app: App = { doc, today, month, view, filters, setMonth, go, mutate, show: setForm, close: () => setForm(null), toast: setText, lock, session, sync }
  const Screen = SCREENS[view], add = () => setForm(<AddMenu />)
  const link = ([v, l, Icon]: [View, string, LucideIcon], short = l) => <button key={v} className={view === v ? 'active' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}><Icon /><span>{short}</span></button>
  const currency = <div className="money" role="group" aria-label="Afficher les totaux en">{CURRENCIES.map((c) => <button key={c} aria-pressed={doc.settings.displayCurrency === c} onClick={() => doc.settings.displayCurrency !== c && void mutate((d) => setSettings(d, { displayCurrency: c }), `Totaux affichés en ${LABEL[c]}. Vos opérations ne changent pas.`)}>{LABEL[c]}</button>)}</div>
  return <Ctx.Provider value={app}>
    <nav className="side" aria-label="Navigation principale"><div className="brand"><img src={logo} alt="" /><span>{APP}</span></div>
      {NAV.map((g) => <div key={g.group}><p>{g.group}</p>{g.items.map((x) => link(x))}</div>)}<small>{VERSION.replace('v', 'V')}</small></nav>
    <div className="page"><header><div className="brand"><img src={logo} alt="" /><span>{APP}</span></div>{currency}<button className="icon locknow" aria-label={session.demo ? 'Quitter la découverte' : 'Verrouiller'} onClick={lock}><LockKeyhole /></button></header>
      {session.demo && <div className="demo" role="note"><span><b>Données d’exemple.</b> Rien n’est enregistré.</span><button onClick={lock}>Quitter</button></div>}
      {session.readonly && <div className="demo" role="note"><span><b>Hors connexion, lecture seule.</b> Dernière version reçue par cet appareil.</span><button onClick={lock}>Se reconnecter</button></div>}
      <main><div className="top"><h1>{TITLES[view]}</h1><div className="controls">
        {MONTHLY.includes(view) && <div className="date"><button className="icon" aria-label="Mois précédent" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft /></button><button className="now" aria-live="polite" title="Revenir au mois en cours" onClick={() => setMonth(monthOf(today))}>{showMonth(month)}</button><button className="icon" aria-label="Mois suivant" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight /></button></div>}
        <button className="cta add" onClick={add}><Plus />Ajouter</button></div></div>
        {cloud && <button className="dknet" onClick={() => setForm(<Devices />)}><MonitorSmartphone />{online || 'Connexion…'} · Appareils</button>}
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
