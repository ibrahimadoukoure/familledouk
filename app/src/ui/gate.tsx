/** Écran d'entrée : budget partagé (si un serveur est configuré), budget de cet appareil, ou découverte. */
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import logo from '../assets/logo.png'
import { todayIn } from '../domain/dates'
import { emptyDoc } from '../domain/defaults'
import { demoDoc } from '../domain/demo'
import type { Doc } from '../domain/types'
import { CloudSession, deviceLabel, hasOfflineCopy, OfflineError, OfflineSession, refused, shareable, status, type Status } from '../services/cloud'
import { DemoSession, exists, hasOldData, rescueOld, Session, type Store } from '../services/vault'
import { ask } from './ask'
import { download } from './files'
import { Text } from './kit'
import { PASS_MIN, VERSION } from './settings'
import { APP, errorsOf } from './state'
import type { Errors } from '../domain/types'

const HAS = 'Un budget existe déjà. Ouvrez-le pour y faire vos modifications : elles y seront conservées. Celles de l’exemple n’y sont pas ajoutées.'
type Enter = (x: { session: Store; doc: Doc }) => void
/** `start` : budget préparé depuis la découverte, utilisé seulement si l'on crée un nouveau budget. */

export function Gate({ enter, start }: { enter: Enter; start: Doc | null }) {
  const [shared, setShared] = useState<boolean | null>(shareable && location.protocol !== 'file:' ? null : false)
  /** Un budget déjà tenu sur cet appareil reste proposé en premier, tant que le partage n'y a jamais servi. */
  useEffect(() => {
    if (shared === null) void Promise.all([exists().catch(() => false), hasOfflineCopy()]).then(([local, copy]) => setShared((s) => s ?? (copy || refused() || !local)))
  }, [shared])
  return <main className="dkgate">
    <section><div className="dkcover"><img src={logo} alt="" />{APP}</div>{shared === null ? <p>Ouverture…</p> : shared ? <Shared enter={enter} start={start} /> : <Local enter={enter} start={start} />}
      <div className="try"><button className="soft wide" onClick={() => { const doc = demoDoc(todayIn('Africa/Abidjan')); enter({ session: new DemoSession(doc), doc }) }}>Découvrir avec des données d’exemple</button>
        <p>Foyer fictif : vos modifications n’y sont pas conservées et votre budget n’est pas touché.</p></div></section>
    {shareable && shared !== null && <button className="soft quiet" onClick={() => setShared(!shared)}>{shared ? 'Ouvrir le budget gardé sur cet appareil' : 'Ouvrir le budget partagé du foyer'}</button>}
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
      setSay('Fichier créé : gardez-le, il s’ouvre avec ce même mot de passe. Ouvrez votre budget, exportez-en une sauvegarde, puis choisissez « Restaurer » dans les réglages. Attention : la restauration remplace le budget ouvert.')
    } catch (x) { setSay(Object.values(errorsOf(x))[0]!) }
    setBusy(false)
  }
  return <details className="dkold"><summary>Récupérer les données de l’ancienne application</summary><form onSubmit={submit} noValidate>
    <p>Elles sont encore sur cet appareil et ne seront pas effacées.</p>
    <Text label="Ancien mot de passe" name="ancien" type="password" auto="current-password" value={pass} set={setPass} max={200} />
    <button className="soft wide" disabled={busy}>Créer le fichier de sauvegarde</button><p role="status">{say}</p></form></details>
}

function Local({ enter, start }: { enter: Enter; start: Doc | null }) {
  const [state, setState] = useState<'chargement' | 'nouveau' | 'verrouille' | 'indisponible'>('chargement')
  const [a, setA] = useState(''), [b, setB] = useState(''), [errors, setErrors] = useState<Errors>({}), [busy, setBusy] = useState(false)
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
    } catch (x) { setErrors({ a: Object.values(errorsOf(x))[0]! }); setBusy(false) }
  }
  return <form onSubmit={submit} noValidate>
    <h1>{fresh ? 'Créer le budget du foyer' : 'Bon retour'}</h1>
    {state === 'chargement' ? <p>Ouverture…</p> : state === 'indisponible' ? <p role="alert" className="error">Ce navigateur bloque le stockage ou le chiffrement. Ouvrez l’application en HTTPS, hors navigation privée.</p> : <>
      <p>{fresh ? 'Vos données sont chiffrées sur cet appareil avec votre phrase secrète. Il n’existe aucun moyen de la récupérer : notez-la en lieu sûr. Vous avez déjà une sauvegarde .ffos ou .dk ? Créez d’abord ce budget, puis choisissez « Restaurer » dans les réglages.' : 'Saisissez votre phrase secrète.'}</p>
      {start && <p className="note">{fresh ? 'Vos modifications de l’exemple seront reprises dans ce budget.' : HAS}</p>}
      {location.protocol === 'file:' && <p className="note">Fichier ouvert sans site : ce budget reste dans ce navigateur, sur cet appareil. Sur un téléphone, utilisez plutôt l’adresse du site, sinon vos modifications peuvent disparaître.</p>}
      <Text label="Phrase secrète" name="a" type="password" auto={fresh ? 'new-password' : 'current-password'} value={a} set={setA} errors={errors} max={200} />
      {fresh && <Text label="Confirmer" name="b" type="password" auto="new-password" value={b} set={setB} errors={errors} max={200} />}
      <button className="cta wide" disabled={busy}>{busy ? 'Vérification…' : fresh ? 'Créer' : 'Déverrouiller'}</button></>}
  </form>
}

function Shared({ enter, start }: { enter: Enter; start: Doc | null }) {
  const [now, setNow] = useState<Status | null>(null), [offline, setOffline] = useState(false), [copy, setCopy] = useState(false)
  const [recover, setRecover] = useState(false), [errors, setErrors] = useState<Errors>({}), [busy, setBusy] = useState(false)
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
    if (Object.keys(bad).length || (recover && !await ask('Définir cet appareil comme principal et retirer les autres ?', 'Définir', true))) return
    setBusy(true)
    try { enter(offline ? await OfflineSession.enter(f.password) : await CloudSession.enter({ ...f, recover }, first, start ?? undefined)) } catch (x) { setErrors(errorsOf(x)); setBusy(false) }
  }
  return <form onSubmit={submit} noValidate>
    <h1>{offline ? 'Hors connexion' : first ? 'Activer le foyer' : recover ? 'Rétablir mon accès' : 'Mon budget familial'}</h1>
    {offline ? <p role="alert">Le budget partagé est injoignable.{copy ? ' Vous pouvez ouvrir la dernière version reçue et y faire vos saisies : elles seront envoyées à votre prochaine connexion.' : refused() ? ' Le foyer a fermé l’accès de cet appareil, ou le mot de passe a changé : une connexion à Internet et le mot de passe actuel sont nécessaires.' : ' Vérifiez votre connexion à Internet.'}</p>
      : !now ? <p>Connexion…</p> : <p>{first ? 'Sur votre appareil principal, choisissez le mot de passe commun. Personne ne pourra le retrouver : notez-le en lieu sûr.' : recover ? 'Le code d’activation désigne cet appareil comme principal. Le mot de passe du foyer reste nécessaire : le code ne le remplace pas.' : 'Budget partagé et chiffré, quatre appareils au maximum.'}</p>}
    {start && now && <p className="note">{first ? 'Vos modifications de l’exemple seront reprises dans ce budget.' : HAS}</p>}
    {now && <Text label="Identifiant" name="user" auto="username" value={f.user} set={set('user')} errors={errors} />}
    {now && code && <Text label="Code privé d’activation" name="code" type="password" value={f.code} set={set('code')} errors={errors} />}
    {(now || copy) && <Text label="Mot de passe" name="password" type="password" auto={first ? 'new-password' : 'current-password'} value={f.password} set={set('password')} errors={errors} max={200} />}
    {first && <Text label="Confirmer" name="confirm" type="password" auto="new-password" value={f.confirm} set={set('confirm')} errors={errors} max={200} />}
    {now && <Text label="Nom de cet appareil" name="label" value={f.label} set={set('label')} errors={errors} max={36} hint="Visible par le foyer. Un nom neutre suffit, par exemple « Téléphone 1 »." />}
    {errors._ && <p role="alert" className="error">{errors._}</p>}
    {(now || copy) && <button className="cta wide" disabled={busy}>{busy ? 'Vérification…' : offline ? 'Ouvrir hors connexion' : first ? 'Activer le foyer' : recover ? 'Rétablir mon accès' : 'Se connecter'}</button>}
    {offline && <button type="button" className="soft wide" onClick={look}>Réessayer la connexion</button>}
    {now && !first && <button type="button" className="soft quiet" onClick={() => { setRecover(!recover); setErrors({}) }}>{recover ? 'Annuler' : 'Appareil principal perdu ?'}</button>}
  </form>
}
