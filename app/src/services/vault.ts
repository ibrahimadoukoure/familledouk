/**
 * Coffre local chiffré (IndexedDB). Chaque écriture vérifie la révision dans la même transaction :
 * deux onglets ne peuvent pas s'écraser. Une copie chiffrée est gardée chaque jour et avant tout remplacement.
 */
import { checkDoc } from '../domain/check'
import type { Doc } from '../domain/types'
import { holdStorage } from './remember'
import { deriveKey, newSalt, open, parseSealed, seal, type Sealed } from './crypto'

/**
 * Le mot de passe est bon, mais une donnée ne passe plus le contrôle d'intégrité. Rien n'est effacé : l'écran d'entrée propose
 * la dernière copie saine et l'export du budget tel quel, au lieu de fermer la porte.
 */
export class DamagedError extends Error {
  constructor(why: string, readonly rescue: Rescue) { super(why) }
}
export interface Rescue {
  /** Date et contenu de la dernière copie automatique saine. */
  copy: { savedAt: string; doc: Doc } | null
  /** Le budget illisible, chiffré avec le même mot de passe. */
  raw(): Promise<string>
  /** Repart de la copie saine. La version illisible est d'abord gardée parmi les copies. */
  resume(): Promise<{ session: Store; doc: Doc }>
}
/** Contrôle le document lu. En cas de refus, cherche la copie saine la plus récente que ce mot de passe ouvre. */
export async function checkOrRescue(raw: unknown, passphrase: string, copies: () => Promise<(Sealed & { savedAt: string })[]>, resume: (doc: Doc) => Promise<{ session: Store; doc: Doc }>): Promise<Doc> {
  try { return checkDoc(raw) } catch (e) {
    const keys = new Map<string, Promise<CryptoKey>>()
    let copy: Rescue['copy'] = null
    for (const s of await copies().catch(() => [])) {
      try {
        if (!keys.has(s.salt)) keys.set(s.salt, deriveKey(passphrase, s.salt))
        const x = await open(s, await keys.get(s.salt)!)
        copy = { savedAt: s.savedAt, doc: checkDoc((x as { data?: unknown })?.data ?? x) }
        break
      } catch { /* autre mot de passe ou même défaut : copie suivante */ }
    }
    throw new DamagedError(e instanceof Error ? e.message : 'Données illisibles', { copy, raw: () => makeBackup(raw as Doc, passphrase), resume: () => { if (!copy) throw new Error('Aucune copie saine.'); return resume(copy.doc) } })
  }
}

interface Stored extends Sealed { rev: number; savedAt: string }
export interface Snapshot extends Stored { id: number; reason: string }
const KEEP = 12

export class ConflictError extends Error {}
export class PassphraseError extends Error {}
/** Le navigateur a refusé d'écrire, faute de place : rien n'est confirmé et la saisie reste à l'écran. */
export class FullError extends Error { constructor() { super('Espace insuffisant. Rien n’a été enregistré. Libérez de la place sur l’appareil, puis réessayez : votre saisie est encore à l’écran. Vous pouvez aussi exporter une sauvegarde depuis les réglages.') } }
export const orFull = (e: unknown) => (e instanceof DOMException && e.name === 'QuotaExceededError' ? new FullError() : e)

let dbPromise: Promise<IDBDatabase> | null = null
const db = () => (dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open('family-finance-os', 1)
  r.onupgradeneeded = () => {
    r.result.createObjectStore('vault')
    r.result.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true })
  }
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => { dbPromise = null; reject(r.error) }
}))
const get = <T>(r: IDBRequest<T>) => new Promise<T>((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error) })

const read = async () => get((await db()).transaction('vault').objectStore('vault').get('main') as IDBRequest<Stored | undefined>)
export const exists = async () => !!(await read())
/** Budget tenu sur cet appareil et pas encore réuni au budget partagé. Une saisie faite depuis la réunion le propose à nouveau. */
const JOINED = 'douk-reuni'
export const leftover = async () => { const v = await read(); return !!v && localStorage.getItem(JOINED) !== v.salt + ':' + v.rev }
export const markJoined = async () => { const v = await read(); if (v) localStorage.setItem(JOINED, v.salt + ':' + v.rev) }

const write = (next: Stored, expected: number | null, reason: string | null) => put(next, expected, reason).catch((e) => { throw orFull(e) })
async function put(next: Stored, expected: number | null, reason: string | null) {
  const tx = (await db()).transaction(['vault', 'snapshots'], 'readwrite')
  const done = new Promise<void>((ok, ko) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => ko(tx.error ?? new ConflictError('Le budget a été modifié dans un autre onglet.')) })
  done.catch(() => {})
  const vault = tx.objectStore('vault'), snaps = tx.objectStore('snapshots')
  const current = await get(vault.get('main') as IDBRequest<Stored | undefined>)
  if ((current?.rev ?? null) !== expected) { tx.abort(); throw new ConflictError('Le budget a été modifié dans un autre onglet.') }
  const daily = current && current.savedAt.slice(0, 10) !== next.savedAt.slice(0, 10)
  if (current && (reason || daily)) {
    snaps.add({ ...current, reason: reason ?? 'Copie quotidienne' })
    const keys = await get(snaps.getAllKeys())
    keys.slice(0, Math.max(0, keys.length - KEEP)).forEach((k) => snaps.delete(k))
  }
  vault.put(next, 'main')
  await done
}

/** Ce que l'interface attend d'une session, chiffrée ou d'essai. */
export interface Store {
  readonly demo: boolean
  /** Budget partagé entre appareils : voir cloud.ts. */
  readonly shared?: boolean
  /** Budget partagé ouvert sans Internet. */
  readonly offline?: boolean
  /** Enregistrements gardés sur l'appareil, pas encore reçus par le serveur. */
  readonly waiting?: number
  /** `from` : document dont `doc` est issu. Rend la version retenue si elle diffère de `doc`. */
  save(doc: Doc, reason?: string | null, from?: Doc): Promise<Doc | void>
  reload(): Promise<Doc>
  changePassphrase(current: string, next: string): Promise<void>
  /** Copies automatiques gardées sur l'appareil. */
  copies?(): Promise<Snapshot[]>
}
/** Mode découverte : tout reste en mémoire, rien n'est écrit sur l'appareil. */
export class DemoSession implements Store {
  readonly demo = true
  readonly example: Doc
  constructor(private doc: Doc) { this.example = doc }
  async save(doc: Doc) { this.doc = doc }
  async reload() { return this.doc }
  async changePassphrase(): Promise<void> { throw new Error('Indisponible avec les données d’exemple.') }
}

/** Session ouverte. La clé reste en mémoire, non exportable, et disparaît au verrouillage. */
export class Session implements Store {
  readonly demo = false
  copies = snapshots
  private constructor(private key: CryptoKey, private salt: string, private rev: number) {}

  static async create(passphrase: string, doc: Doc): Promise<Session> {
    const salt = newSalt(), key = await deriveKey(passphrase, salt)
    await write({ ...(await seal(doc, key, salt)), rev: 1, savedAt: new Date().toISOString() }, null, null)
    holdStorage()
    return new Session(key, salt, 1)
  }
  static async unlock(passphrase: string): Promise<{ session: Session; doc: Doc }> {
    const s = await read()
    if (!s) throw new Error('Aucun budget sur cet appareil.')
    const key = await deriveKey(passphrase, s.salt)
    let raw: unknown
    try { raw = await open(s, key) } catch { throw new PassphraseError('Phrase secrète incorrecte.') }
    holdStorage()
    const session = new Session(key, s.salt, s.rev)
    return { session, doc: await checkOrRescue(raw, passphrase, snapshots, async (doc) => { await session.save(doc, 'Version illisible'); return { session, doc } }) }
  }
  /** Ne rend la main qu'après écriture confirmée. `reason` force une copie de l'état précédent. */
  async save(doc: Doc, reason: string | null = null): Promise<void> {
    await write({ ...(await seal(doc, this.key, this.salt)), rev: this.rev + 1, savedAt: new Date().toISOString() }, this.rev, reason)
    this.rev++
  }
  async reload(): Promise<Doc> {
    const s = await read()
    if (!s) throw new Error('Coffre introuvable.')
    let raw: unknown
    try { raw = await open(s, this.key) } catch { throw new PassphraseError('La phrase secrète a changé. Verrouillez puis rouvrez.') }
    this.rev = s.rev
    return checkDoc(raw)
  }
  async changePassphrase(current: string, next: string): Promise<void> {
    const s = await read()
    let raw: unknown
    try { raw = await open(s!, await deriveKey(current, s!.salt)) } catch { throw new PassphraseError('Phrase secrète actuelle incorrecte.') }
    const salt = newSalt(), key = await deriveKey(next, salt)
    await write({ ...(await seal(raw, key, salt)), rev: this.rev + 1, savedAt: new Date().toISOString() }, this.rev, null)
    this.key = key; this.salt = salt; this.rev++
  }
}

export const snapshots = async (): Promise<Snapshot[]> =>
  ((await get((await db()).transaction('snapshots').objectStore('snapshots').getAll())) as Snapshot[]).reverse()

export type BackupContent = { kind: 'v2'; date: string; doc: Doc } | { kind: 'v1'; date: string; data: unknown }

export async function makeBackup(doc: Doc, passphrase: string): Promise<string> {
  const salt = newSalt()
  return JSON.stringify(await seal({ type: 'family-finance-v2', date: new Date().toISOString(), doc }, await deriveKey(passphrase, salt), salt))
}
/** Données de la version 1 restées dans ce navigateur, sous son adresse. Elles sont lues, jamais modifiées ni effacées. */
const OLD = () => 'budget-local-v2:' + location.pathname.replace(/[^/]*$/, '')
export const hasOldData = () => { try { return localStorage.getItem(OLD()) !== null } catch { return false } }
export async function rescueOld(passphrase: string): Promise<string> {
  let data: { ops?: unknown }
  try {
    const kept = JSON.parse(localStorage.getItem(OLD())!) as Sealed
    data = ((await open(kept, await deriveKey(passphrase, kept.salt))) as { data: typeof data }).data
    if (!Array.isArray(data?.ops)) throw new Error()
  } catch { throw new PassphraseError('Mot de passe incorrect, ou données illisibles. Rien n’a été modifié.') }
  const salt = newSalt()
  return JSON.stringify(await seal({ type: 'budget-famille-v1', date: new Date().toISOString(), data }, await deriveKey(passphrase, salt), salt))
}
export async function readBackup(text: string, passphrase: string): Promise<BackupContent> {
  let sealed: Sealed
  try { sealed = parseSealed(text) } catch { throw new Error('Ce fichier n’est pas une sauvegarde de l’application.') }
  let raw: { type?: string; date: string; doc?: unknown; data?: unknown }
  try { raw = (await open(sealed, await deriveKey(passphrase, sealed.salt))) as typeof raw } catch { throw new PassphraseError('Phrase secrète du fichier incorrecte, ou fichier abîmé.') }
  if (raw.type === 'family-finance-v2') return { kind: 'v2', date: raw.date, doc: checkDoc(raw.doc) }
  if (raw.type === 'budget-famille-v1') return { kind: 'v1', date: raw.date, data: raw.data }
  throw new Error('Type de sauvegarde inconnu.')
}
export async function openSnapshot(s: Snapshot, passphrase: string): Promise<Doc> {
  let raw: unknown
  try { raw = await open(s, await deriveKey(passphrase, s.salt)) } catch { throw new PassphraseError('Phrase secrète en vigueur à cette date incorrecte.') }
  // Une copie du budget partagé range le document sous `data`.
  return checkDoc((raw as { data?: unknown })?.data ?? raw)
}
