import { useEffect, useState } from 'react'
import { CloudSession, type Device } from '../services/cloud'
import { ask } from './ask'
import { Sheet, Text } from './kit'
import { live } from '../domain/engine'
import { format } from '../domain/money'
import type { Doc } from '../domain/types'
import { PassForm } from './settings'
import { errorsOf, useApp } from './state'

/** Les dernières saisies arrivées dans le budget partagé : la même liste sur chaque appareil prouve que le partage fonctionne. */
function Latest() {
  const { doc } = useApp(), list = live(doc.entries).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5)
  if (!list.length) return null
  return <><h3>Dernières saisies du foyer</h3>{list.map((e) => <div className="move" key={e.id}><span>{e.title}<small>{new Date(e.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</small></span><b>{format(e.amount, e.currency)}</b></div>)}</>
}

export function Devices() {
  const { session, sync, show, refresh, toast } = useApp()
  const [list, setList] = useState<Device[] | null>(null), [error, setError] = useState(''), cloud = session as CloudSession
  const [older, setOlder] = useState(0), [pass, setPass] = useState(''), [busy, setBusy] = useState(false)
  const attempt = async (fn: () => Promise<Doc>, done: string) => { setBusy(true); setError(''); try { refresh(await fn()); toast(done); setPass('') } catch (e) { setError(Object.values(errorsOf(e))[0]!) } setBusy(false); await look() }
  const look = () => cloud.older().then((l) => setOlder(l.length), () => {})
  const alone = async () => {
    if (!await ask('Déconnecter tous les autres appareils ? Chacun se reconnectera avec le mot de passe du foyer. Leurs saisies non envoyées partiront à ce moment-là.\n\nUne fiche ouverte mais pas encore enregistrée sur un autre appareil serait perdue.', 'Déconnecter', true)) return
    setBusy(true); setError('')
    let failed = ''
    try { const n = await cloud.removeOthers(); toast(n > 1 ? `${n} appareils déconnectés.` : 'Un appareil déconnecté.') } catch (e) { failed = Object.values(errorsOf(e))[0]! }
    await load(); if (failed) setError(failed)
    setBusy(false)
  }
  const load = () => sync().then(setList, (e) => setError(Object.values(errorsOf(e))[0]!))
  useEffect(() => { void load(); void look() }, [])
  return <Sheet title={list ? `Appareils : ${list.length} sur 4` : 'Appareils'} dirty={false}>
    {list?.map((d) => <div className="bill" key={d.id}><span className="line"><span><b>{d.label}</b><small>{[d.main && 'Appareil principal', d.me && 'Celui-ci'].filter(Boolean).join(' · ') || 'Autorisé'}</small></span></span>
      {cloud.owner && !d.main && <button type="button" className="soft" onClick={async () => { if (!await ask(`Retirer « ${d.label} » ? Il devra se reconnecter avec le mot de passe. Une copie chiffrée du budget peut rester sur cet appareil : s’il est perdu ou volé, changez aussi le mot de passe du foyer.`, 'Retirer', true)) return; try { await cloud.removeDevice(d.id); await load() } catch (e) { setError(Object.values(errorsOf(e))[0]!) } }}>Retirer</button>}</div>)}
    {cloud.owner && !!list?.some((d) => !d.me) && <button type="button" className="soft wide" disabled={busy} onClick={() => void alone()}>Déconnecter tous les autres appareils</button>}
    {!list && !error && <p>Lecture…</p>}{error && <p role="alert" className="error">{error}</p>}
    {!!list && <Latest />}
    {cloud.waiting > 0 && <div className="note"><p>{cloud.waiting > 1 ? `${cloud.waiting} enregistrements attendent` : 'Un enregistrement attend'} le retour du réseau, chiffré{cloud.waiting > 1 ? 's' : ''} sur cet appareil.</p>
      <span className="actions"><button type="button" className="soft" disabled={busy} onClick={() => void load()}>Envoyer maintenant</button>
        {error && !error.startsWith('Connexion') && <button type="button" className="danger" disabled={busy} onClick={async () => await ask('Oublier les saisies en attente ? Elles seront perdues et le budget reviendra à la version partagée.', 'Oublier', true) && void attempt(() => cloud.forget(), 'Saisies en attente oubliées.')}>Oublier ces saisies</button>}</span></div>}
    {older > 0 && <div className="note"><p>Des saisies faites hors connexion sont chiffrées avec l’ancien mot de passe.</p><Text label="Ancien mot de passe" name="older" type="password" value={pass} set={setPass} />
      <button type="button" className="soft" disabled={busy || !pass} onClick={() => void attempt(() => cloud.recover(pass), 'Saisies récupérées.')}>Récupérer ces saisies</button></div>}
    {cloud.owner ? <button type="button" className="soft wide" onClick={() => show(<PassForm />)}>Changer le mot de passe</button> : null}
  </Sheet>
}
