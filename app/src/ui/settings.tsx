import { useEffect, useMemo, useState } from 'react'
import { convert, format, LABEL, parseAmount, readRate, type Currency } from '../domain/money'
import { showDate, showMonth } from '../domain/dates'
import { canadaCategories, FIRST_NAMES, TIMEZONES } from '../domain/defaults'
import { balance, isStale, live, rateAt } from '../domain/engine'
import { restore, save, setSettings, trimHistory } from '../domain/commands'
import { convertLegacy, legacyPeople, type LegacyReport, type OldData } from '../domain/legacy'
import type { Base, CollectionName, Doc, Member, Settings } from '../domain/types'
import { makeBackup, openSnapshot, readBackup, type Snapshot } from '../services/vault'
import { AmountInput } from './amount'
import { ask } from './ask'
import { CategoryForm, DeleteButton, RateForm, RateSites } from './forms'
import { Check, Pick, Sheet, Text, useSubmit } from './kit'
import { download, lastBackup, markBackup } from './files'
import { forget, isHeld } from '../services/remember'
import { APP, errorsOf, useApp } from './state'
import { Section } from './parts'
import { CategoryIcon } from './icons'

export const PASS_MIN = 12
export const VERSION = 'version 4.3'
function MemberForm({ member }: { member?: Member }) {
  const { errors, busy, run } = useSubmit()
  const [name, setName] = useState(member?.name ?? '')
  return <Sheet title={member ? 'Modifier la personne' : 'Ajouter une personne'} submit="Enregistrer" errors={errors} busy={busy} danger={member && !member.common && <DeleteButton name="members" id={member.id} />}
    onSubmit={() => run((d, c) => save(d, 'members', { ...(member ? { id: member.id } : {}), name: name.trim(), common: member?.common ?? false }, c), 'Enregistré.')}>
    <Text label="Nom affiché" name="name" value={name} set={setName} errors={errors} max={40} /></Sheet>
}

function Converter() {
  const { doc, today } = useApp()
  const [from, setFrom] = useState<Currency>('CAD'), [text, setText] = useState('100'), [manual, setManual] = useState('')
  const to: Currency = from === 'CAD' ? 'XOF' : 'CAD'
  const known = rateAt(doc.rates, today), typed = readRate(manual), rate = manual.trim() ? ('rate' in typed ? typed.rate : null) : known?.xofPerCad ?? null
  const n = parseAmount(text, from)
  return <Section title="Convertisseur">
    <div className="two"><div className="field"><label htmlFor="cv">Montant en {LABEL[from]}</label><AmountInput id="cv" currency={from} value={text} set={setText} /></div>
      <div className="field"><label htmlFor="cr">Autre taux</label><input id="cr" inputMode="decimal" placeholder="1 $ CA = … FCFA" value={manual} onChange={(e) => setManual(e.target.value)} /></div></div>
    <p className="result" aria-live="polite">{n === null ? 'Montant illisible.' : !rate ? (manual ? 'Taux illisible.' : 'Aucun taux connu : saisissez-en un.') : <>≈ <b>{format(convert(n, from, to, rate), to)}</b></>}</p>
    {rate && <p>1 $ CA = {rate.replace('.', ',')} FCFA, {manual.trim() ? 'taux manuel non enregistré' : `taux du ${showDate(known!.date)}, source : ${known!.source}`}. {!manual.trim() && isStale(known!, today, doc.settings.staleDays) && <b className="error">Taux périmé. </b>}Résultat arrondi {to === 'XOF' ? 'au franc' : 'au cent'}. Estimation hors frais : votre banque appliquera son propre taux.</p>}
    <button className="soft" onClick={() => { setFrom(to); setText('') }}>Inverser : {LABEL[to]} → {LABEL[from]}</button></Section>
}

function ExportForm() {
  const { doc, today, close, toast } = useApp()
  const [a, setA] = useState(''), [b, setB] = useState(''), [errors, setErrors] = useState({}), [busy, setBusy] = useState(false)
  return <Sheet title="Exporter une sauvegarde" submit="Créer le fichier" errors={errors} busy={busy} dirty={false} onSubmit={async () => {
    if (a.trim().length < PASS_MIN) return setErrors({ a: `${PASS_MIN} caractères au minimum.` })
    if (a !== b) return setErrors({ b: 'Les deux saisies diffèrent.' })
    setBusy(true)
    try { download(await makeBackup(doc, a), `Gestion-Douk-family-${today}.ffos`, 'application/octet-stream'); markBackup(today); close(); toast('Sauvegarde créée. Rangez-la hors de ce téléphone.') } catch (e) { setErrors(errorsOf(e)) } finally { setBusy(false) }
  }}><p>Le fichier est chiffré. Sans cette phrase secrète, personne ne pourra l’ouvrir, vous compris.</p>
    <Text label="Phrase secrète du fichier" name="a" type="password" auto="new-password" value={a} set={setA} errors={errors} />
    <Text label="Confirmer" name="b" type="password" auto="new-password" value={b} set={setB} errors={errors} /></Sheet>
}

const count = (d: Doc) => `${live(d.accounts).length} comptes, ${live(d.entries).length} revenus et dépenses, ${live(d.transfers).length} virements, ${live(d.budgets).length} budgets`
function Preview({ doc, today }: { doc: Doc; today: string }) {
  return <div className="note"><p>{count(doc)}.</p>{live(doc.accounts).map((a) => <div className="move" key={a.id}><span>{a.name}</span><b>{format(balance(doc, a, today), a.currency)}</b></div>)}</div>
}
function ImportForm() {
  const { doc, today, mutate, close } = useApp()
  const [file, setFile] = useState<File | null>(null), [pass, setPass] = useState(''), [errors, setErrors] = useState({}), [busy, setBusy] = useState(false)
  const [old, setOld] = useState<OldData | null>(null), [people, setPeople] = useState<Record<string, string>>({})
  const [ready, setReady] = useState<{ doc: Doc; date?: string; report?: LegacyReport } | null>(null)
  const wrap = async (fn: () => Promise<void> | void) => { setBusy(true); setErrors({}); try { await fn() } catch (e) { setErrors(errorsOf(e)) } finally { setBusy(false) } }
  const submit = () => wrap(async () => {
    if (ready) {
      if (live(doc.entries).length + live(doc.accounts).length && !await ask('Vos données actuelles seront remplacées. Une copie sera gardée dans « Copies automatiques ».', 'Remplacer', true)) return
      const e = await mutate(() => ready.doc, 'Sauvegarde restaurée.', 'Avant restauration')
      if (e) setErrors(e); else close()
    } else if (old) {
      const report = convertLegacy(old, people, { today, now: new Date().toISOString() })
      setReady({ doc: report.doc, report })
    } else {
      if (!file) throw new Error('Choisissez un fichier.')
      if (file.size > 40_000_000) throw new Error('Fichier trop volumineux.')
      const b = await readBackup(await file.text(), pass)
      if (b.kind === 'v2') return setReady({ doc: b.doc, date: b.date })
      const data = b.data as OldData, names = legacyPeople(data), free = ['mem-1', 'mem-2']
      setPeople(Object.fromEntries(names.map((n) => [n, /commun/i.test(n) ? 'mem-commun' : free.shift() ?? ''])))
      setOld(data)
    }
  })
  return <Sheet title="Restaurer une sauvegarde" submit={ready ? 'Remplacer par cette sauvegarde' : old ? 'Vérifier la reprise' : 'Ouvrir le fichier'} errors={errors} busy={busy} onSubmit={submit}>
    {!old && !ready && <><p>Fichier .ffos de cette application, ou .dk de l’ancienne version. L’ancienne application et son fichier ne sont pas modifiés.</p>
      <div className="field"><label htmlFor="bk">Fichier</label><input id="bk" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
      <Text label="Phrase secrète du fichier" name="pass" type="password" value={pass} set={setPass} /></>}
    {old && !ready && <><p>Sauvegarde de l’ancienne application. À quel profil correspond chaque personne ?</p>
      {Object.keys(people).map((n) => <Pick key={n} label={n} name={n} value={people[n]!} set={(v) => setPeople({ ...people, [n]: v })} empty="Nouvelle personne" options={[...FIRST_NAMES.map((n): [string, string] => [n.id, n.name]), ['mem-commun', 'Commun (foyer)']]} />)}
      {!Object.keys(people).length && <p>Aucune opération : seules les prévisions seront reprises.</p>}</>}
    {ready && <>{ready.date && <p>Sauvegarde du {new Date(ready.date).toLocaleString('fr-FR')}.</p>}<Preview doc={ready.doc} today={today} />
      {ready.report && <p>{ready.report.compared} totaux comparés à l’ancien calcul, sans écart. L’ancienne version n’ayant pas de comptes, tout est placé sur un « Compte repris » : rapprochez-le ensuite avec votre solde réel.</p>}</>}
  </Sheet>
}
function SnapshotForm({ snap }: { snap: Snapshot }) {
  const { today, mutate, close } = useApp()
  const [pass, setPass] = useState(''), [doc, setDoc] = useState<Doc | null>(null), [errors, setErrors] = useState({}), [busy, setBusy] = useState(false)
  return <Sheet title="Copie automatique" submit={doc ? 'Revenir à cette copie' : 'Ouvrir la copie'} errors={errors} busy={busy} onSubmit={async () => {
    setBusy(true)
    try { if (!doc) setDoc(await openSnapshot(snap, pass)); else { const e = await mutate(() => doc, 'Copie restaurée.', 'Avant retour arrière'); if (e) setErrors(e); else close() } } catch (e) { setErrors(errorsOf(e)) } finally { setBusy(false) }
  }}><p>{snap.reason}, état du {new Date(snap.savedAt).toLocaleString('fr-FR')}.</p>
    {doc ? <Preview doc={doc} today={today} /> : <Text label="Phrase secrète en vigueur à cette date" name="pass" type="password" value={pass} set={setPass} errors={errors} />}</Sheet>
}
export function PassForm() {
  const { session, close, toast } = useApp()
  const [f, setF] = useState({ old: '', a: '', b: '' }), [errors, setErrors] = useState({}), [busy, setBusy] = useState(false)
  return <Sheet title={session.shared ? 'Changer le mot de passe' : 'Changer la phrase secrète'} submit="Changer" errors={errors} busy={busy} dirty={false} onSubmit={async () => {
    if (f.a.trim().length < PASS_MIN) return setErrors({ a: `${PASS_MIN} caractères au minimum.` })
    if (f.a !== f.b) return setErrors({ b: 'Les deux saisies diffèrent.' })
    setBusy(true)
    try { await session.changePassphrase(f.old, f.a); close(); toast(session.shared ? 'Mot de passe changé. Les autres appareils devront se reconnecter.' : 'Phrase secrète changée.') } catch (e) { setErrors(errorsOf(e)) } finally { setBusy(false) }
  }}>{session.shared && <p>Les autres appareils seront déconnectés et devront utiliser le nouveau mot de passe.</p>}{([['old', session.shared ? 'Mot de passe actuel' : 'Phrase actuelle'], ['a', session.shared ? 'Nouveau mot de passe' : 'Nouvelle phrase'], ['b', 'Confirmer']] as const).map(([k, l]) => <Text key={k} label={l} name={k} type="password" value={f[k]} set={(v) => setF({ ...f, [k]: v })} errors={errors} />)}</Sheet>
}

const BOUNDS = { staleDays: [1, 365], alertDays: [0, 60], lockMinutes: [1, 60] } as const
/** Nombre enregistré par son bouton ou la touche Entrée. Tant qu'il ne l'est pas, le champ le dit. */
function NumberSetting({ id, label, value, save }: { id: keyof typeof BOUNDS; label: string; value: number; save: (n: number) => void }) {
  const [text, setText] = useState(String(value)), [min, max] = BOUNDS[id], n = Number(text), changed = text !== String(value), valid = /^\d+$/.test(text) && n >= min && n <= max
  return <form className="field number" noValidate onSubmit={(e) => { e.preventDefault(); if (changed && valid) save(n) }}><label htmlFor={id}>{label}</label>
    <span><input id={id} type="text" inputMode="numeric" maxLength={3} value={text} aria-invalid={!valid} aria-describedby={id + 'h'} onChange={(e) => setText(e.target.value.trim())} />{changed && <button className="cta small" disabled={!valid}>Enregistrer</button>}</span>
    <small id={id + 'h'} className={valid ? '' : 'error'} aria-live="polite">{!valid ? `Indiquez un nombre entre ${min} et ${max}.` : changed ? `Pas encore enregistré. Valeur en vigueur : ${value}.` : 'Enregistré.'}</small></form>
}
/** Place prise par l'historique des fiches, et son allègement à la demande. */
function HistorySize() {
  const { doc, mutate, toast } = useApp()
  const limit = new Date(Date.now() - 365 * 86_400_000).toISOString()
  const { total, removed, after } = useMemo(() => { const t = trimHistory(doc, limit.slice(0, 10)), size = (d: Doc) => new Blob([JSON.stringify(d)]).size; return { total: size(doc), removed: t.removed, after: size(t.doc) } }, [doc])
  const ko = (n: number) => `${Math.max(1, Math.round(n / 1024)).toLocaleString('fr-FR')} Ko`
  return <Section title="Taille du budget"><p>{ko(total)} avant chiffrement, historique des modifications compris. {removed > 0 ? `L’historique contient ${removed} étape${removed > 1 ? 's' : ''} de plus d’un an qui peu${removed > 1 ? 'vent' : 't'} être retirée${removed > 1 ? 's' : ''}.` : 'Aucune étape d’historique de plus d’un an à retirer.'}</p>
    {removed > 0 && <button className="soft" onClick={async () => {
      if (!await ask(`Retirer définitivement ${removed} étape${removed > 1 ? 's' : ''} d’historique de plus d’un an ? Les montants, les soldes, la création et les trois dernières étapes de chaque fiche restent. Le budget passera de ${ko(total)} à ${ko(after)}.`, 'Alléger', true)) return
      const e = await mutate((d) => trimHistory(d, limit.slice(0, 10)).doc, 'Historique allégé.'); if (e) toast(Object.values(e)[0]!)
    }}>Alléger l’historique</button>}</Section>
}

function useSettings() {
  const { doc, mutate, toast } = useApp()
  const s = doc.settings
  const patch = async (p: Partial<Settings>, extra?: (d: Doc) => Doc) => { const e = await mutate((d) => setSettings(extra ? extra(d) : d, p), 'Réglage enregistré.'); if (e) toast(Object.values(e)[0]!) }
  const num = (label: string, key: keyof typeof BOUNDS) => <NumberSetting key={key + s[key]} id={key} label={label} value={s[key]} save={(n) => patch({ [key]: n })} />
  return { patch, num }
}

export function Currencies() {
  const { doc, today, show } = useApp()
  const s = doc.settings, { patch, num } = useSettings()
  const rates = live(doc.rates).sort((a, b) => b.date.localeCompare(a.date))
  return <><div className="cols"><Converter /><Section title="Affichage des totaux"><p>Les opérations gardent toujours leur devise d’origine. Ces choix ne changent que les totaux affichés.</p>
      <Pick label="Totaux affichés en" name="dc" value={s.displayCurrency} set={(v) => patch({ displayCurrency: v as Currency })} options={[['XOF', 'FCFA'], ['CAD', 'Dollar canadien']]} />
        <Pick label="Valorisation des totaux" name="val" value={s.valuation} set={(v) => patch({ valuation: v as Settings['valuation'] })} options={[['rapport', 'Dernier taux connu'], ['historique', 'Taux à la date de l’opération']]} />
    </Section></div>
    <Section title="Taux de change" action={<button className="soft" onClick={() => show(<RateForm />)}>+ Taux</button>}>
      {rates.length ? rates.slice(0, 8).map((r) => <button className="line" key={r.id} onClick={() => show(<RateForm key={r.id} rate={r} />)}><span><b>1 $ CA = {r.xofPerCad.replace('.', ',')} FCFA</b><small>{showDate(r.date)} · {r.source}</small></span>{r === rates[0] && isStale(r, today, s.staleDays) && <em className="tag late">Périmé</em>}</button>) : <p>Aucun taux. Aucune valeur n’est supposée : saisissez un taux avec sa date et sa source.</p>}
      <p>Relever le taux du jour sur un site de référence :</p><RateSites />
      {num('Signaler un taux après (jours)', 'staleDays')}</Section>
  </>
}

export function Categories() {
  const { doc, show } = useApp()
  const list = live(doc.categories)
  const uses = new Map<string, number>()
  for (const e of live(doc.entries)) uses.set(e.categoryId, (uses.get(e.categoryId) ?? 0) + 1)
  return <>{(['depense', 'revenu'] as const).map((k) => { const all = list.filter((c) => c.kind === k), top = all.filter((c) => !c.parentId || !all.some((p) => p.id === c.parentId)); return <Section key={k} title={k === 'depense' ? 'Dépenses' : 'Revenus'} action={k === 'depense' ? <button className="cta small" onClick={() => show(<CategoryForm />)}>+ Catégorie</button> : undefined}>
    <div className="catgrid">{top.flatMap((c) => [c, ...all.filter((x) => x.parentId === c.id)]).map((c) => <button key={c.id} className={'line' + (c.parentId ? ' child' : '')} onClick={() => show(<CategoryForm key={c.id} category={c} />)}><CategoryIcon doc={doc} id={c.id} /><span><b>{c.name}</b><small>{[c.parentId && 'dans ' + doc.categories.find((p) => p.id === c.parentId)?.name, k === 'depense' && c.nature, c.obligatory && 'obligatoire', c.archived && 'désactivée', uses.get(c.id) && `${uses.get(c.id)} opération${uses.get(c.id)! > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</small></span></button>)}</div></Section> })}</>
}

const TRASH: [CollectionName, string][] = [['entries', 'Opération'], ['transfers', 'Virement'], ['adjustments', 'Ajustement'], ['recurring', 'Récurrence'], ['accounts', 'Compte'], ['categories', 'Catégorie'], ['goals', 'Objectif'], ['rates', 'Taux'], ['members', 'Personne'], ['budgets', 'Budget']]
export function SettingsScreen() {
  const { doc, mutate, show, toast, session, go } = useApp()
  const s = doc.settings
  const [snaps, setSnaps] = useState<Snapshot[]>([])
  useEffect(() => { void session.copies?.().then(setSnaps, () => {}) }, [doc, session])
  const { patch, num } = useSettings(), [held, setHeld] = useState<boolean | null>(null)
  useEffect(() => { void isHeld().then(setHeld) }, [])
  const country = (c: string) => patch(c === 'CA' ? { country: 'CA', timezone: 'America/Toronto', displayCurrency: 'CAD' } : { country: 'CI', timezone: 'Africa/Abidjan', displayCurrency: 'XOF' },
    (d) => c === 'CA' ? { ...d, categories: [...d.categories, ...canadaCategories().filter((x) => !d.categories.some((y) => y.id === x.id))] } : d)
  const trash = TRASH.flatMap(([n, l]) => (doc[n] as Base[]).filter((x) => x.deletedAt).map((x) => ({ n, l, x: x as Base & { title?: string; name?: string; reason?: string; month?: string; currency?: Currency } })))
  return <>
    <Section title="Pays"><p>Changer de pays modifie l’affichage et les propositions, jamais vos opérations.</p>
      <div className="two"><Pick label="Contexte" name="country" value={s.country} set={country} options={[['CI', 'Côte d’Ivoire'], ['CA', 'Canada']]} />
        <Pick label="Fuseau horaire" name="tz" value={s.timezone} set={(v) => patch({ timezone: v })} options={Object.entries(TIMEZONES)} /></div>
    </Section>
    <Section title="Foyer" action={<button className="soft" onClick={() => show(<MemberForm />)}>+ Personne</button>}>{live(doc.members).map((m) => <button className="line" key={m.id} onClick={() => show(<MemberForm key={m.id} member={m} />)}><span><b>{m.name}</b><small>{m.common ? 'Opérations communes' : 'Membre'}</small></span></button>)}</Section>
    {session.demo ? <Section title="Sauvegardes"><p>Indisponibles avec les données d’exemple. Quittez la découverte pour créer ou restaurer votre budget.</p></Section> : <Section title="Sauvegardes" action={<span className="actions"><button className="cta small" onClick={() => show(<ExportForm />)}>Exporter</button><button className="soft" onClick={() => show(<ImportForm />)}>Restaurer</button></span>}>
      <p>{session.shared ? 'Le budget partagé est gardé chiffré sur le serveur, avec des copies sur cet appareil. Exportez tout de même une sauvegarde chaque mois : c’est la seule que vous maîtrisez entièrement.' : 'Vos données ne vivent que dans ce navigateur. Exportez une sauvegarde chaque semaine et gardez-la ailleurs : effacer les données du navigateur efface tout, copies automatiques comprises.'}</p>
      <p><b>{lastBackup() ? `Dernière sauvegarde exportée depuis cet appareil : ${showDate(lastBackup()!)}.` : 'Aucune sauvegarde exportée depuis cet appareil.'}</b> Pour la reprendre ailleurs, ouvrez l’application sur l’autre appareil, créez ou ouvrez un budget, puis « Restaurer ».</p>
      {held !== null && <p>{held ? 'Ce navigateur s’est engagé à ne pas effacer vos données pour libérer de la place.' : 'Ce navigateur peut effacer les données de l’application s’il manque de place : gardez une sauvegarde récente.'}</p>}
      {snaps.length > 0 && <details><summary>Copies automatiques ({snaps.length})</summary>{snaps.map((x) => <button className="line" key={x.id} onClick={() => show(<SnapshotForm key={x.id} snap={x} />)}><span><b>{new Date(x.savedAt).toLocaleString('fr-FR')}</b><small>{x.reason}</small></span></button>)}</details>}</Section>}
    <Section title="Sécurité et alertes" action={!session.demo && !session.offline && <button className="soft" onClick={() => show(<PassForm />)}>{session.shared ? 'Mot de passe' : 'Phrase secrète'}</button>}><div className="two">{num('Verrouiller après (minutes)', 'lockMinutes')}{num('Alerter avant l’échéance (jours)', 'alertDays')}</div>
      <Check label="Verrouiller dès que je quitte l’application" value={!!s.lockOnHide} set={(v) => void patch({ lockOnHide: v })} />
      <p>Le mot de passe sera redemandé à chaque retour et une saisie non enregistrée sera perdue. Consulter un site de taux ou choisir un fichier depuis l’application ne verrouille pas.{(session.shared || session.offline) && ' Ce choix vaut pour tous les appareils du foyer.'}</p></Section>
    {!session.demo && <HistorySize />}
    {trash.length > 0 && <Section title="Corbeille"><details><summary>{trash.length} fiche{trash.length > 1 ? 's' : ''}</summary>{trash.map(({ n, l, x }) => <div className="bill" key={x.id}><span className="line"><span><b>{x.title ?? x.name ?? x.reason ?? (x.month ? `Budget de ${showMonth(x.month).toLowerCase()} en ${LABEL[x.currency!]}` : l)}</b><small>{l} · supprimé le {new Date(x.deletedAt!).toLocaleDateString('fr-FR')}</small></span></span>
      <button className="soft" onClick={async () => { const e = await mutate((d, c) => restore(d, n, x.id, c), 'Fiche restaurée.'); if (e) toast(Object.values(e)[0]!) }}>Restaurer</button></div>)}</details></Section>}
    <Section title="À propos"><p>{APP}, {VERSION}. {session.shared || session.offline ? 'Budget partagé : seul un texte chiffré est envoyé au serveur du foyer.' : 'Vos données restent sur cet appareil.'}</p>
      <span className="actions"><button className="soft" onClick={() => go('devises')}>Devises et taux</button><button className="soft" onClick={() => go('categories')}>Catégories</button><button className="soft" onClick={() => { forget(); toast('Préférences d’affichage effacées. Votre budget n’est pas touché.') }}>Effacer les préférences d’affichage</button></span></Section>
  </>
}
