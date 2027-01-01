import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeftRight, Globe, ChartColumn, ChevronLeft, ChevronRight, Coins, HandCoins, House, LayoutDashboard, PiggyBank, LockKeyhole, Menu, Plus, ReceiptText, Settings2, Tags, Target, Wallet, Landmark, BanknoteArrowDown, ListChecks, MonitorSmartphone, type LucideIcon } from 'lucide-react'
import logo from './assets/logo.png'
import './styles.css'
import { LABEL, CURRENCIES } from './domain/money'
import { addMonths, monthOf, showMonth, todayIn } from './domain/dates'
import { setSettings } from './domain/commands'
import { fromDemo } from './domain/start'
import { awaitsPayday, awaitsUpkeep, upkeep } from './domain/upkeep'
import { awaitsWater } from './domain/water'
import { followSalaries } from './domain/savings'
import type { Filters } from './domain/journal'
import type { Doc } from './domain/types'
import { CloudSession, deviceLabel, LOCK_EVENT, OfflineError, OfflineSession, ServerError, shareable, status } from './services/cloud'
import { ConflictError, DemoSession, leftover, type Store } from './services/vault'
import { installable } from './services/install'
import { reloadTo, useUpdate } from './services/update'
import { Ask, ask, dismiss } from './ui/ask'
import { watchTheme } from './services/theme'
import { Dashboard } from './ui/dashboard'
import { Debts } from './ui/debts'
import { Devices } from './ui/devices'
import { AddMenu } from './ui/forms'
import { Gate } from './ui/gate'
import { Home } from './ui/home'
import { Incomes } from './ui/income'
import { Sheet } from './ui/kit'
import { LivingCost } from './ui/living'
import { Projects } from './ui/projects'
import { Reunite } from './ui/reunite'
import { Savings } from './ui/savings'
import { SaveBar } from './ui/savebar'
import { EyeButton } from './ui/secret'
import { Categories, Currencies, SettingsScreen, VERSION } from './ui/settings'
import { Simple } from './ui/simple'
import { APP, Ctx, errorsOf, useApp, type App, type View } from './ui/state'
import { Accounts, BudgetScreen, Charges, Journal, Reports } from './ui/views'

const NAV: { group: string; items: [View, string, LucideIcon][] }[] = [
  { group: 'Au quotidien', items: [['tableau', 'Accueil', House], ['simple', 'Mon mois', ListChecks], ['journal', 'Opérations', ArrowLeftRight], ['revenus', 'Salaires et revenus', BanknoteArrowDown], ['charges', 'Factures et échéances', ReceiptText], ['budget', 'Budget', Wallet]] },
  { group: 'Patrimoine', items: [['comptes', 'Comptes', Landmark], ['epargne', 'Épargne', PiggyBank], ['dettes', 'Dettes et tontines', HandCoins], ['projets', 'Projets et placements', Target]] },
  { group: 'Analyse', items: [['bilan', 'Bilan', ChartColumn], ['accueil', 'Vue détaillée', LayoutDashboard], ['vie', 'Coût de la vie', Globe]] },
  { group: 'Configuration', items: [['devises', 'Devises et taux', Coins], ['categories', 'Catégories', Tags], ['reglages', 'Réglages', Settings2]] },
]
const ITEMS = NAV.flatMap((g) => g.items), BOTTOM: View[] = ['tableau', 'simple', 'epargne']
const TITLES = Object.fromEntries(ITEMS.map(([v, l]) => [v, l])) as Record<View, string>
const SCREENS: Record<View, () => React.ReactNode> = { tableau: Dashboard, simple: Simple, epargne: Savings, accueil: Home, journal: Journal, revenus: Incomes, charges: Charges, budget: BudgetScreen, comptes: Accounts, projets: Projects, dettes: Debts, bilan: Reports, vie: LivingCost, devises: Currencies, categories: Categories, reglages: SettingsScreen }
const MONTHLY: View[] = ['tableau', 'simple', 'accueil', 'journal', 'revenus', 'charges', 'budget', 'comptes', 'epargne', 'bilan']
installable()
watchTheme()
/** État du partage montré en haut de chaque écran. */
interface Link { kind: 'attend' | 'ok' | 'coupe' | 'erreur'; text: string }

function Root() {
  const [open, setOpen] = useState<{ session: Store; doc: Doc } | null>(null), [start, setStart] = useState<Doc | null>(null)
  /** Budget de cet appareil, ouvert, que l'on veut réunir au budget partagé : il traverse l'écran de connexion en mémoire. */
  const [carry, setCarry] = useState<Doc | null>(null)
  const update = useUpdate(!open && !start && !carry)
  const lock = useCallback(() => { dismiss(); setOpen((o) => { if (o?.session instanceof CloudSession) o.session.end(); return null }) }, [])
  return <>{open ? <Main update={update} session={open.session} first={open.doc} lock={lock} begin={(d) => { setStart(d); setOpen(null) }} share={(d) => { setCarry(d); setOpen(null) }} joining={open.session.shared ? carry : null} joined={() => setCarry(null)} /> : <Gate update={update} start={start} carry={carry} enter={(x) => { setStart(null); if (!x.session.shared) setCarry(null); setOpen(x) }} />}<Ask /></>
}

function Main({ update, session, first, lock, begin, share, joining, joined }: { update: string | null; session: Store; first: Doc; lock: () => void; begin: (doc: Doc) => void; share: (doc: Doc) => void; joining: Doc | null; joined: () => void }) {
  const [doc, setDoc] = useState(first), [view, setView] = useState<View>('tableau'), [filters, setFilters] = useState<Filters>({}), [visit, setVisit] = useState(0), [form, setForm] = useState<React.ReactNode>(null), [text, setText] = useState<{ text: string; undo?: () => void } | null>(null)
  const [notes, setNotes] = useState<string[]>(() => (session instanceof CloudSession || session instanceof OfflineSession ? session.notes.splice(0) : [])), [waiting, setWaiting] = useState(session.waiting ?? 0)
  // Masqués à chaque ouverture : le choix de voir les montants n'est jamais gardé.
  const [hidden, setHidden] = useState(true)
  const toast: App['toast'] = useCallback((t, undo) => setText(undo ? { text: t, undo } : { text: t }), [])
  const current = useRef(first), writing = useRef(false)
  const zone = doc.settings.timezone, typing = form !== null
  const [today, setToday] = useState(() => todayIn(zone)), [month, setMonth] = useState(() => monthOf(todayIn(zone)))
  useEffect(() => {
    const tick = () => setToday(todayIn(zone))
    tick(); const t = setInterval(tick, 30_000)
    // Un téléphone suspend les minuteries en arrière-plan : la date est relue dès le retour sur l'application.
    const back = ['visibilitychange', 'focus', 'pageshow']
    back.forEach((e) => window.addEventListener(e, tick, true))
    return () => { clearInterval(t); back.forEach((e) => window.removeEventListener(e, tick, true)) }
  }, [zone])
  // Le mois affiché suit le calendrier. Une saisie en cours est d'abord terminée, et un autre mois ouvert exprès n'est pas quitté.
  const known = useRef(monthOf(today))
  useEffect(() => {
    const now = monthOf(today)
    if (now === known.current) return
    const move = () => {
      if (typing || now === known.current || document.activeElement?.matches('main input:not([type=checkbox]),main select,main textarea')) return
      const was = known.current
      known.current = now
      setMonth((m) => (m === was ? now : m))
      toast(`Nouveau mois : ${showMonth(now).toLowerCase()}.`)
    }
    move(); const t = setInterval(move, 2000)
    return () => clearInterval(t)
  }, [today, typing, toast])
  useEffect(() => { if (!text) return; const t = setTimeout(() => setText(null), text.undo ? 9000 : 4000); return () => clearTimeout(t) }, [text])

  // Verrouillage après inactivité, page masquée comprise.
  const minutes = doc.settings.lockMinutes, onHide = !!doc.settings.lockOnHide
  useEffect(() => {
    let last = Date.now(), away = 0
    // Ouvrir un site de taux ou choisir un fichier masque aussi la page : ce départ voulu ne verrouille pas.
    const leaving = (e: Event) => { if ((e.target as Element | null)?.closest?.('a[target=_blank],input[type=file]')) away = Date.now() }
    const check = () => { if (Date.now() - last >= minutes * 60_000) lock() }
    const active = () => { check(); last = Date.now() }
    const hide = () => { document.body.classList.toggle('covered', document.hidden); if (!document.hidden) check(); else if (onHide && Date.now() - away > 3000) lock() }
    const events = ['pointerdown', 'keydown', 'scroll'], t = setInterval(check, 5000)
    events.forEach((e) => document.addEventListener(e, active, true)); document.addEventListener('visibilitychange', hide); document.addEventListener('click', leaving, true)
    return () => { clearInterval(t); events.forEach((e) => document.removeEventListener(e, active, true)); document.removeEventListener('visibilitychange', hide); document.removeEventListener('click', leaving, true); document.body.classList.remove('covered') }
  }, [minutes, onHide, lock])

  const tell = useCallback((l: string[]) => { if (l.length) setNotes((n) => [...n, ...l.filter((x) => !n.includes(x))]) }, [])
  const mutate: App['mutate'] = async (fn, done, snapshot, undo) => {
    if (writing.current) return { _: 'Un enregistrement est déjà en cours.' }
    writing.current = true
    try {
      const from = current.current, clock = { today: todayIn(from.settings.timezone), now: new Date().toISOString(), ...(session.shared || session.offline ? { by: deviceLabel() } : {}) }, wanted = fn(from, clock)
      const next = wanted === from ? from : followSalaries(from, wanted, clock)
      if (next !== from) {
        const kept = (await session.save(next, snapshot, from)) ?? next
        current.current = kept; setDoc(kept); setWaiting(session.waiting ?? 0)
        if (session instanceof CloudSession) tell(session.notes.splice(0))
      }
      if (done) toast(session.waiting ? `${done} Gardé sur cet appareil, envoi au retour du réseau.` : cloud && next !== from ? `${done} Enregistré pour tout le foyer.` : done, undo)
      return null
    } catch (e) {
      if (e instanceof ConflictError) {
        try { current.current = await session.reload(); setDoc(current.current) } catch (x) { return errorsOf(x) }
        return { _: `${e.message || 'Le budget a été modifié ailleurs.'} Les données viennent d’être relues : vérifiez puis enregistrez à nouveau.` }
      }
      return errorsOf(e)
    } finally { writing.current = false }
  }
  // Santé, noms de départ et revenus réguliers à recevoir : faits hors saisie, jamais sur un essai ni hors connexion.
  const tries = useRef(0)
  useEffect(() => {
    if (session.demo || session.offline || typing || tries.current > 3 || !awaitsUpkeep(doc, today)) return
    let done: string[] = []
    void mutate((d, c) => { const r = upkeep(d, c); done = r.notes; return r.doc }, undefined, awaitsWater(doc) ? 'Avant la mise à jour 8.0' : awaitsPayday(doc, today) ? 'Avant la correction des salaires' : undefined).then((e) => { if (e) tries.current++; else { tries.current = 0; tell(done) } })
  }, [doc, today, typing])
  const adopt = async () => {
    if (!(session instanceof DemoSession)) return
    if (await ask('Créer votre vrai budget ? Il sera chiffré et conservé.\n\nVos noms, catégories, réglages et montants prévus modifiés sont repris. Les comptes, revenus et opérations de l’exemple ne le sont pas, car ils sont fictifs.', 'Créer mon budget'))
      begin(fromDemo(current.current, session.example, { today, now: new Date().toISOString() }))
  }
  const cloud = session instanceof CloudSession ? session : null
  const sync: App['sync'] = useCallback(async () => {
    if (!cloud) return []
    const r = await cloud.pull()
    if (r.doc) { current.current = r.doc; setDoc(r.doc) }
    setWaiting(cloud.waiting); tell(r.notes)
    if (r.sent) toast(r.sent > 1 ? `${r.sent} saisies en attente envoyées.` : 'Saisie en attente envoyée.')
    return r.devices
  }, [cloud, tell, toast])
  const [link, setLink] = useState<Link>({ kind: 'attend', text: 'Connexion…' })
  // Un budget resté sur cet appareil n'a jamais rejoint celui du foyer : ses saisies y sont invisibles, on propose de les réunir.
  const [aside, setAside] = useState(false)
  useEffect(() => { if (joining) { setForm(<Reunite ready={joining} />); joined() } }, [])
  useEffect(() => { if (cloud && !typing) void leftover().then(setAside, () => {}) }, [cloud, typing])
  // Budget partagé : relu à l'ouverture, au retour sur la page et toutes les 20 s, jamais pendant une saisie. Le serveur refuse de toute façon une version dépassée.
  useEffect(() => {
    if (!cloud) return
    let alive = true, busy = false, struck = 0
    const key = () => { struck = Date.now() }
    const tick = async () => {
      if (Date.now() >= cloud.expiry) return lock()
      if (busy || document.hidden || writing.current) return
      // Une case seulement touchée ne bloque plus la mise à jour : seule une frappe récente la retarde, le temps de finir.
      if (typing || (Date.now() - struck < 8000 && document.activeElement?.matches('input:not([type=checkbox]),select,textarea'))) return
      busy = true
      try { await sync(); if (alive) setLink({ kind: 'ok', text: 'Partagé, à jour à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) }) } catch (e) { if (alive) setLink(e instanceof OfflineError && !(e instanceof ServerError) ? { kind: 'coupe', text: 'Pas de connexion' } : { kind: 'erreur', text: Object.values(errorsOf(e))[0]! }) } finally { busy = false }
    }
    const refused = (e: Event) => { if (cloud.owns((e as CustomEvent).detail)) lock() }
    void tick(); const t = setInterval(tick, 20_000)
    document.addEventListener('visibilitychange', tick); document.addEventListener('input', key, true); window.addEventListener('online', tick); window.addEventListener(LOCK_EVENT, refused)
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', tick); document.removeEventListener('input', key, true); window.removeEventListener('online', tick); window.removeEventListener(LOCK_EVENT, refused) }
  }, [cloud, sync, typing, lock])
  // Ouverte sans Internet : dès que le serveur répond, l'écran demande la reconnexion qui enverra les saisies.
  const [reachable, setReachable] = useState(false)
  useEffect(() => {
    if (!session.offline || reachable) return
    const look = () => { if (!document.hidden) void status().then(() => setReachable(true), () => {}) }, t = setInterval(look, 60_000)
    window.addEventListener('online', look); document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); window.removeEventListener('online', look); document.removeEventListener('visibilitychange', look) }
  }, [session, reachable])
  const retry = () => void sync().then(() => setLink({ kind: 'ok', text: 'Partagé, à jour' }), (e) => toast(Object.values(errorsOf(e))[0]!))
  const go: App['go'] = (v, f = {}) => { setFilters(f); setView(v); setVisit((n) => n + 1); setForm(null); window.scrollTo(0, 0) }
  const app: App = { hidden, setHidden, doc, today, month, view, filters, setMonth, go, mutate, show: setForm, close: () => setForm(null), toast, lock, session, sync, refresh: (d) => { current.current = d; setDoc(d); setWaiting(session.waiting ?? 0); tell(cloud?.notes.splice(0) ?? []) } }
  const Screen = SCREENS[view], add = () => setForm(<AddMenu />)
  const nav = ([v, l, Icon]: [View, string, LucideIcon], short = l) => <button key={v} className={view === v ? 'active' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}><Icon /><span>{short}</span></button>
  const currency = <div className="money" role="group" aria-label="Afficher les totaux en">{CURRENCIES.map((c) => <button key={c} aria-pressed={doc.settings.displayCurrency === c} onClick={() => doc.settings.displayCurrency !== c && void mutate((d) => setSettings(d, { displayCurrency: c }), `Totaux affichés en ${LABEL[c]}. Vos opérations ne changent pas.`)}>{LABEL[c]}</button>)}</div>
  return <Ctx.Provider value={app}>
    <nav className="side" aria-label="Navigation principale"><div className="brand"><img src={logo} alt="" /><span>{APP}</span></div>
      {NAV.map((g) => <div key={g.group}><p>{g.group}</p>{g.items.map((x) => nav(x))}</div>)}<small>{VERSION.replace('v', 'V')}</small></nav>
    <div className="page"><header><div className="brand"><img src={logo} alt="" /><span>{APP}</span></div>{currency}<EyeButton className="locknow" /><button className="icon locknow" aria-label={session.demo ? 'Quitter la découverte' : 'Verrouiller'} onClick={lock}><LockKeyhole /></button></header>
      {update && <div className="demo alone" role="note"><b>Nouvelle version</b><button onClick={() => { if (!writing.current) reloadTo(update) }}>Mettre à jour</button></div>}
      {session.demo && <div className="demo" role="note"><span><b>Exemple.</b> Rien n’est conservé.</span><span className="both"><button onClick={() => void adopt()}>Créer mon budget</button><button onClick={lock}>Quitter</button></span></div>}
      {cloud && aside && <div className="demo alone" role="note"><span>Un autre budget est resté sur cet appareil, <b>hors du partage</b>.</span><button onClick={() => setForm(<Reunite />)}>Réunir</button></div>}
      {session.offline && <div className="demo" role="note"><span><b>{reachable ? 'Internet est revenu : reconnectez-vous.' : 'Hors connexion.'}</b> {waiting ? `${waiting} saisie${waiting > 1 ? 's' : ''} en attente.` : 'Vos saisies ne sont pas encore partagées.'}</span><button onClick={lock}>Se reconnecter</button></div>}
      {notes.length > 0 && <div className="demo notes" role="alert"><span>{notes.map((n) => <span key={n}>{n}</span>)}</span><button onClick={() => setNotes([])}>Compris</button></div>}
      <main><div className="top"><h1>{TITLES[view]}</h1><div className="controls">
        {MONTHLY.includes(view) && <div className="date"><button className="icon" aria-label="Mois précédent" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft /></button><button className="now" aria-live="polite" title="Revenir au mois en cours" onClick={() => setMonth(monthOf(today))}>{showMonth(month)}</button><button className="icon" aria-label="Mois suivant" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight /></button></div>}
        <button className="cta add" onClick={add}><Plus />Ajouter</button></div></div>
        {cloud && <button className={'dknet ' + link.kind} aria-label={`${link.kind === 'erreur' ? 'Partage interrompu' : link.text}. Appareils`} onClick={() => setForm(<Devices />)}><MonitorSmartphone />{link.kind === 'erreur' ? 'Partage interrompu' : link.text}{waiting > 0 && ` · ${waiting} en attente`}</button>}
        <Guard key={visit}><Screen /></Guard></main></div>
    {!session.demo && !session.shared && !session.offline && shareable && location.protocol !== 'file:' && <SaveBar tone="alone"><span><b>Sur cet appareil seulement</b></span><button className="cta" onClick={() => share(current.current)}>Enregistrer pour tous</button></SaveBar>}
    {cloud && (waiting > 0 || link.kind === 'erreur') && <SaveBar tone="stop" alert><span><b>{waiting ? `${waiting} saisie${waiting > 1 ? 's' : ''} pas encore envoyée${waiting > 1 ? 's' : ''}.` : 'Partage interrompu.'}</b> {link.kind === 'erreur' ? link.text : 'Pas de connexion.'}</span><button className="cta" onClick={retry}>{waiting ? 'Enregistrer pour tous' : 'Réessayer'}</button></SaveBar>}
    <nav className="tabs" aria-label="Navigation du téléphone">{ITEMS.filter(([v]) => BOTTOM.slice(0, 2).includes(v)).map((x) => nav(x))}<button className="add plus" aria-label="Ajouter" onClick={add}><Plus /></button>{ITEMS.filter(([v]) => v === 'epargne').map((x) => nav(x))}
      <button className={BOTTOM.includes(view) ? '' : 'active'} onClick={() => setForm(<MenuSheet />)}><Menu /><span>Menu</span></button></nav>
    {form}
    <div className="toast" role="status" aria-live="polite">{text && <span>{text.text}{text.undo && <button onClick={() => { const u = text.undo!; setText(null); u() }}>Annuler</button>}</span>}</div>
  </Ctx.Provider>
}
/** Un écran en défaut ne bloque pas les autres, et rien n'est effacé. */
class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  render() { return this.state.broken ? <section className="card" role="alert"><h2>Cet écran n’a pas pu s’afficher</h2><p>Vos données ne sont pas touchées. Ouvrez un autre écran du menu, ou rechargez la page.</p><button className="cta" onClick={() => location.reload()}>Recharger</button></section> : this.props.children }
}
function MenuSheet() {
  const { go, view, lock, session } = useApp()
  return <Sheet title="Menu" dirty={false}>{NAV.map((g) => <section key={g.group} className="menugroup" aria-label={g.group}><h3>{g.group}</h3><div className="menu grid2 all">{g.items.filter(([v]) => !BOTTOM.includes(v)).map(([v, l, Icon]) => <button type="button" key={v} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}><i aria-hidden><Icon /></i><b>{l}</b></button>)}
    {g === NAV.at(-1) && <button type="button" onClick={lock}><i aria-hidden><LockKeyhole /></i><b>{session.demo ? 'Quitter la découverte' : 'Verrouiller'}</b></button>}</div></section>)}</Sheet>
}
createRoot(document.getElementById('app')!).render(<Root />)
