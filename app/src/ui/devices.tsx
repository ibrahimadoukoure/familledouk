import { useEffect, useState } from 'react'
import { CloudSession, type Device } from '../services/cloud'
import { ask } from './ask'
import { Sheet, Text } from './kit'
import type { Doc } from '../domain/types'
import { PassForm } from './settings'
import { errorsOf, useApp } from './state'

export function Devices() {
  const { session, sync, show, refresh, toast } = useApp()
  const [list, setList] = useState<Device[] | null>(null), [error, setError] = useState(''), cloud = session as CloudSession
  const [older, setOlder] = useState(0), [pass, setPass] = useState(''), [busy, setBusy] = useState(false)
  const attempt = async (fn: () => Promise<Doc>, done: string) => { setBusy(true); setError(''); try { refresh(await fn()); toast(done); setPass('') } catch (e) { setError(Object.values(errorsOf(e))[0]!) } setBusy(false); await look() }
  const look = () => cloud.older().then((l) => setOlder(l.length), () => {})
  const load = () => sync().then(setList, (e) => setError(Object.values(errorsOf(e))[0]!))
  useEffect(() => { void load(); void look() }, [])
  return <Sheet title={list ? `Appareils : ${list.length} sur 4` : 'Appareils'} dirty={false}>
    <p>Chaque navigateur occupe une place. Verrouiller l’application conserve cette place.</p>
    {list?.map((d) => <div className="bill" key={d.id}><span className="line"><span><b>{d.label}</b><small>{[d.main && 'Appareil principal', d.me && 'Celui-ci'].filter(Boolean).join(' · ') || 'Autorisé'}</small></span></span>
      {cloud.owner && !d.main && <button type="button" className="soft" onClick={async () => { if (!await ask(`Retirer « ${d.label} » ? Il devra se reconnecter avec le mot de passe. Une copie chiffrée du budget peut rester sur cet appareil : s’il est perdu ou volé, changez aussi le mot de passe du foyer.`, 'Retirer', true)) return; try { await cloud.removeDevice(d.id); await load() } catch (e) { setError(Object.values(errorsOf(e))[0]!) } }}>Retirer</button>}</div>)}
    {!list && !error && <p>Lecture…</p>}{error && <p role="alert" className="error">{error}</p>}
    {cloud.waiting > 0 && <div className="note"><p>{cloud.waiting > 1 ? `${cloud.waiting} enregistrements attendent` : 'Un enregistrement attend'} le retour du réseau, chiffré{cloud.waiting > 1 ? 's' : ''} sur cet appareil.</p>
      <span className="actions"><button type="button" className="soft" disabled={busy} onClick={() => void load()}>Envoyer maintenant</button>
        {error && !error.startsWith('Connexion') && <button type="button" className="danger" disabled={busy} onClick={async () => await ask('Oublier les saisies en attente ? Elles seront perdues et le budget reviendra à la version partagée.', 'Oublier', true) && void attempt(() => cloud.forget(), 'Saisies en attente oubliées.')}>Oublier ces saisies</button>}</span></div>}
    {older > 0 && <div className="note"><p>Des saisies faites hors connexion sont chiffrées avec l’ancien mot de passe.</p><Text label="Ancien mot de passe" name="older" type="password" value={pass} set={setPass} />
      <button type="button" className="soft" disabled={busy || !pass} onClick={() => void attempt(() => cloud.recover(pass), 'Saisies récupérées.')}>Récupérer ces saisies</button></div>}
    {cloud.owner ? <button type="button" className="soft wide" onClick={() => show(<PassForm />)}>Changer le mot de passe</button> : <p>Le retrait d’un appareil et le changement de mot de passe se font depuis l’appareil principal.</p>}
  </Sheet>
}
