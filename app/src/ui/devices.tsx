import { useEffect, useState } from 'react'
import { CloudSession, type Device } from '../services/cloud'
import { Sheet } from './kit'
import { PassForm } from './settings'
import { errorsOf, useApp } from './state'

export function Devices() {
  const { session, sync, show } = useApp()
  const [list, setList] = useState<Device[] | null>(null), [error, setError] = useState(''), cloud = session as CloudSession
  const load = () => sync().then(setList, (e) => setError(Object.values(errorsOf(e))[0]!))
  useEffect(() => { void load() }, [])
  return <Sheet title={list ? `Appareils : ${list.length} sur 4` : 'Appareils'} dirty={false}>
    <p>Chaque navigateur occupe une place. Verrouiller l’application conserve cette place.</p>
    {list?.map((d) => <div className="bill" key={d.id}><span className="line"><span><b>{d.label}</b><small>{[d.main && 'Appareil principal', d.me && 'Celui-ci'].filter(Boolean).join(' · ') || 'Autorisé'}</small></span></span>
      {cloud.owner && !d.main && <button type="button" className="soft" onClick={async () => { if (!confirm(`Retirer « ${d.label} » ? Il devra se reconnecter avec le mot de passe.`)) return; try { await cloud.removeDevice(d.id); await load() } catch (e) { setError(Object.values(errorsOf(e))[0]!) } }}>Retirer</button>}</div>)}
    {!list && !error && <p>Lecture…</p>}{error && <p role="alert" className="error">{error}</p>}
    {cloud.owner ? <button type="button" className="soft wide" onClick={() => show(<PassForm />)}>Changer le mot de passe</button> : <p>Le retrait d’un appareil et le changement de mot de passe se font depuis l’appareil principal.</p>}
  </Sheet>
}
