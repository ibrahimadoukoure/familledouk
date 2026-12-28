/** Écran d'entrée : budget partagé (si un serveur est configuré), budget de cet appareil, ou découverte. */
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import logo from '../assets/logo.png'
import { todayIn } from '../domain/dates'
import { emptyDoc } from '../domain/defaults'
import { demoDoc } from '../domain/demo'
import type { Doc } from '../domain/types'
import { CloudSession, deviceLabel, FullHouseError, hasOfflineCopy, OfflineError, OfflineSession, refused, shareable, status, type Status } from '../services/cloud'
import { reloadTo } from '../services/update'
import { DamagedError, DemoSession, exists, type Rescue, hasOldData, rescueOld, Session, type Store } from '../services/vault'
import { ask } from './ask'
import { download } from './files'
import { Text } from './kit'
import { PASS_MIN, VERSION } from './settings'
import { APP, errorsOf } from './state'
import type { Errors } from '../domain/types'

const HAS = 'Un budget existe déjà. Les modifications de l’exemple n’y sont pas ajoutées.'
type Enter = (x: { session: Store; doc: Doc }) => void
/** `start` : budget préparé depuis la découverte, utilisé seulement si l'on crée un nouveau budget. */

export function Gate({ update, enter, start, carry }: { update: string | null; enter: Enter; start: Doc | null; carry: Doc | null }) {
  const [shared, setShared] = useState<boolean | null>(carry ? true : shareable && location.protocol !== 'file:' ? null : false)
  /** Un budget déjà tenu sur cet appareil reste proposé en premier, tant que le partage n'y a jamais servi. */
  useEffect(() => {
    if (shared === null) void Promise.all([exists().catch(() => false), hasOfflineCopy()]).then(([local, copy]) => setShared((s) => s ?? (copy || refused() || !local)))
  }, [shared])
  return <main className="dkgate">
    <section><div className="dkcover"><img src={logo} alt="" />{APP}</div>{shared === null ? <p>Ouverture…</p> : shared ? <Shared enter={enter} start={carry ?? start} carrying={!!carry} /> : <Local enter={enter} start={start} />}
      <div className="try"><button className="soft quiet wide" onClick={() => { const doc = demoDoc(todayIn('Africa/Abidjan')); enter({ session: new DemoSession(doc), doc }) }}>Essayer avec un exemple</button></div></section>
    {shareable && shared !== null && <button className="soft quiet" onClick={() => setShared(!shared)}>{shared ? 'Budget de cet appareil' : 'Budget partagé du foyer'}</button>}
    {update && <button className="soft" onClick={() => reloadTo(update)}>Installer la nouvelle version</button>}
    {hasOldData() && <OldData />}
    <p className="version">{APP}, {VERSION}</p></main>
}

/** Reprise des données de la version 1 : un fichier chiffré, à restaurer ensuite dans les réglages. Rien n'est effacé. */
function OldData() {
  const [pass, setPass] = useState(''), [say, setSay] = useState(''), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !pass) return
    setBusy(true); setSay('Lecture en cours…')
    try {
      download(await rescueOld(pass), `Budget-${todayIn('Africa/Abidjan')}.dk`, 'application/octet-stream'); setPass('')
      setSay('Fichier créé. Ouvrez votre budget, puis « Restaurer » dans les réglages : la restauration remplace le budget ouvert.')
    } catch (x) { setSay(Object.values(errorsOf(x))[0]!) }
    setBusy(false)
  }
  return <details className="dkold"><summary>Récupérer l’ancienne application</summary><form onSubmit={submit} noValidate>
    <Text label="Ancien mot de passe" name="ancien" type="password" auto="current-password" value={pass} set={setPass} max={200} />
    <button className="soft wide" disabled={busy}>Créer le fichier de sauvegarde</button><p role="status">{say}</p></form></details>
}

/** Mot de passe accepté, budget illisible : on repart de la dernière copie saine, ou on emporte le fichier. Rien n'est effacé. */
function Damaged({ rescue, why, enter }: { rescue: Rescue; why: string; enter: Enter }) {
  const [busy, setBusy] = useState(false), [say, setSay] = useState('')
  const run = async (fn: () => Promise<void>) => { setBusy(true); setSay(''); try { await fn() } catch (x) { setSay(Object.values(errorsOf(x))[0]!) } setBusy(false) }
  const day = rescue.copy && new Date(rescue.copy.savedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
  return <div className="dkdamaged"><h1>Une donnée est abîmée</h1><p role="alert">Votre budget est toujours là, rien n’est effacé.</p>
    {day ? <><button className="cta wide" disabled={busy} onClick={() => void run(async () => { if (await ask(`Repartir de la copie du ${day} ? Les saisies faites depuis seront à refaire. La version abîmée reste gardée parmi les copies.`, 'Repartir de cette copie', true)) enter(await rescue.resume()) })}>Ouvrir la copie du {day}</button></> : <p>Aucune copie saine sur cet appareil.</p>}
    <button className="soft wide" disabled={busy} onClick={() => void run(async () => { download(await rescue.raw(), `Budget-a-reparer-${todayIn('Africa/Abidjan')}.ffos`, 'application/octet-stream'); setSay('Fichier créé, protégé par le même mot de passe.') })}>Exporter mes données</button>
    <p role="status">{say}</p><details><summary>Détail</summary><p>{why}</p></details></div>
}

function Local({ enter, start }: { enter: Enter; start: Doc | null }) {
  const [state, setState] = useState<'chargement' | 'nouveau' | 'verrouille' | 'indisponible'>('chargement')
  const [a, setA] = useState(''), [b, setB] = useState(''), [errors, setErrors] = useState<Errors>({}), [busy, setBusy] = useState(false), [damaged, setDamaged] = useState<DamagedError | null>(null)
  useEffect(() => {
    if (!globalThis.crypto?.subtle) return setState('indisponible')
    exists().then((e) => setState(e ? 'verrouille' : 'nouveau'), () => setState('indisponible'))
  }, [])
  const fresh = state === 'nouveau'
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (fresh && a.trim().length < PASS_MIN) return setErrors({ a: `Choisissez au moins ${PASS_MIN} caractères, par exemple quatre mots sans lien.` })
    if (fresh && a !== b) return setErrors({ b: 'Les deux saisies diffèrent.' })
    setBusy(true); setErrors({})
    try {
      if (fresh) { const doc = start ?? emptyDoc(); enter({ session: await Session.create(a, doc), doc }) } else enter(await Session.unlock(a))
    } catch (x) { if (x instanceof DamagedError) setDamaged(x); setErrors({ a: Object.values(errorsOf(x))[0]! }); setBusy(false) }
  }
  if (damaged) return <Damaged rescue={damaged.rescue} why={damaged.message} enter={enter} />
  return <form onSubmit={submit} noValidate>
    <h1>{fresh ? 'Créer le budget du foyer' : 'Bon retour'}</h1>
    {state === 'chargement' ? <p>Ouverture…</p> : state === 'indisponible' ? <p role="alert" className="error">Ce navigateur bloque le stockage ou le chiffrement. Ouvrez l’application en HTTPS, hors navigation privée.</p> : <>
      {fresh && <p>Notez cette phrase secrète : elle est irrécupérable.</p>}
      {start && <p className="note">{fresh ? 'Vos modifications de l’exemple seront reprises dans ce budget.' : HAS}</p>}
      {location.protocol === 'file:' && <p className="note">Fichier ouvert sans site : sur un téléphone, vos modifications peuvent disparaître.</p>}
      <Text label="Phrase secrète" name="a" type="password" auto={fresh ? 'new-password' : 'current-password'} value={a} set={setA} errors={errors} max={200} />
      {fresh && <Text label="Confirmer" name="b" type="password" auto="new-password" value={b} set={setB} errors={errors} max={200} />}
      <button className="cta wide" disabled={busy}>{busy ? 'Vérification…' : fresh ? 'Créer' : 'Déverrouiller'}</button></>}
  </form>
}

function Shared({ enter, start, carrying }: { enter: Enter; start: Doc | null; carrying: boolean }) {
  const [now, setNow] = useState<Status | null>(null), [offline, setOffline] = useState(false), [copy, setCopy] = useState(false)
  const [full, setFull] = useState(false), [recover, setRecover] = useState(false), [errors, setErrors] = useState<Errors>({}), [busy, setBusy] = useState(false)
  const [damaged, setDamaged] = useState<DamagedError | null>(null)
  const [f, setF] = useState({ user: '', password: '', confirm: '', code: '', label: deviceLabel() })
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }))
  const look = useCallback(() => {
    setNow(null); setOffline(false); setErrors({})
    status().then(setNow, (e) => { setOffline(true); setErrors(e instanceof OfflineError ? {} : errorsOf(e)); void hasOfflineCopy().then(setCopy) })
  }, [])
  useEffect(look, [look])
  const first = !!now?.first, code = first || recover
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const bad: Errors = {}
    if (!offline && !f.user.trim()) bad.user = 'Indiquez l’identifiant du foyer.'
    if (!f.password) bad.password = 'Indiquez le mot de passe.'
    if (code && !f.code.trim()) bad.code = 'Indiquez le code d’activation.'
    if (first && f.password.trim().length < PASS_MIN) bad.password = `Choisissez au moins ${PASS_MIN} caractères, par exemple quatre mots sans lien.`
    else if (first && f.password === f.code.trim()) bad.password = 'Le mot de passe doit être différent du code d’activation.'
    else if (first && f.password !== f.confirm) bad.confirm = 'Les deux saisies diffèrent.'
    setErrors(bad)
    if (Object.keys(bad).length || (recover && !await ask('Déconnecter tous les autres appareils ? Celui-ci devient le principal. Les autres se reconnecteront avec le mot de passe du foyer.', 'Déconnecter', true))) return
    setBusy(true)
    try { enter(offline ? await OfflineSession.enter(f.password) : await CloudSession.enter({ ...f, recover }, first, start ?? undefined)) } catch (x) { if (x instanceof DamagedError) setDamaged(x); setFull(x instanceof FullHouseError); setErrors(errorsOf(x)); setBusy(false) }
  }
  if (damaged) return <Damaged rescue={damaged.rescue} why={damaged.message} enter={enter} />
  return <form onSubmit={submit} noValidate>
    <h1>{offline ? 'Hors connexion' : first ? 'Activer le foyer' : recover ? 'Entrer sur cet appareil' : 'Budget du foyer'}</h1>
    {offline ? <p role="alert">Le budget partagé est injoignable.{copy ? ' Vos saisies partiront à la prochaine connexion.' : refused() ? ' Le foyer a fermé l’accès de cet appareil, ou le mot de passe a changé.' : ' Vérifiez votre connexion à Internet.'}</p>
      : !now ? <p>Connexion…</p> : (first || recover) && <p>{first ? 'Notez ce mot de passe : personne ne pourra le retrouver.' : 'Cet appareil deviendra le principal.'}</p>}
    {start && now && <p className="note">{carrying ? (first ? 'Votre budget deviendra celui du foyer.' : 'Connectez-vous : vos saisies seront ajoutées au budget du foyer.') : first ? 'Vos modifications de l’exemple seront reprises dans ce budget.' : HAS}</p>}
    {now && <Text label="Identifiant" name="user" auto="username" value={f.user} set={set('user')} errors={errors} />}
    {now && code && <Text label="Code privé d’activation" name="code" type="password" value={f.code} set={set('code')} errors={errors} />}
    {(now || copy) && <Text label="Mot de passe" name="password" type="password" auto={first ? 'new-password' : 'current-password'} value={f.password} set={set('password')} errors={errors} max={200} />}
    {first && <Text label="Confirmer" name="confirm" type="password" auto="new-password" value={f.confirm} set={set('confirm')} errors={errors} max={200} />}
    {now && <Text label="Nom de cet appareil" name="label" value={f.label} set={set('label')} errors={errors} max={36} />}
    {errors._ && <p role="alert" className="error">{errors._}</p>}
    {full && !recover && <button type="button" className="cta wide" onClick={() => { setRecover(true); setErrors({}) }}>Déconnecter les autres et entrer ici</button>}
    {(now || copy) && <button className={full && !recover ? 'soft wide' : 'cta wide'} disabled={busy}>{busy ? 'Vérification…' : offline ? 'Ouvrir hors connexion' : first ? 'Activer le foyer' : recover ? 'Déconnecter les autres et entrer' : 'Se connecter'}</button>}
    {offline && <button type="button" className="soft wide" onClick={look}>Réessayer la connexion</button>}
    {now && !first && <button type="button" className="soft quiet" onClick={() => { setRecover(!recover); setErrors({}) }}>{recover ? 'Annuler' : 'Appareil principal perdu ?'}</button>}
  </form>
}
