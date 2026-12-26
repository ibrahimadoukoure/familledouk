/// <reference types="vite/client" />
/**
 * Budget partagé entre appareils. Le budget est chiffré ici, avec une clé dérivée du mot de passe commun :
 * le serveur ne reçoit que le texte chiffré, une preuve dérivée séparément et le nom donné à l'appareil.
 * L'adresse du serveur est fixée à la construction (VITE_SYNC_URL) ; sans elle, ce mode n'est pas proposé.
 * Le code du serveur ne fait pas partie de ce dépôt : ce fichier ne garantit que le côté application.
 */
import { checkDoc } from '../domain/check'
import { emptyDoc } from '../domain/defaults'
import type { Doc } from '../domain/types'
import { deriveKey, open, parseSealed, seal } from './crypto'
import { ConflictError, PassphraseError, type Snapshot, type Store } from './vault'

const SERVER: string = import.meta.env.VITE_SYNC_URL ?? ''
export const shareable = SERVER !== ''
const endpoint = () => (['localhost', '127.0.0.1'].includes(location.hostname) ? '' : SERVER) + '/api/sync'

const MESSAGES: Record<string, string> = {
  limit: 'Quatre appareils sont déjà autorisés. Retirez-en un depuis l’appareil principal.', wait: 'Trop de tentatives. Réessayez dans une minute.',
  conflict: 'Le budget a été modifié sur un autre appareil.', size: 'Le budget dépasse la capacité de stockage. Exportez une sauvegarde.', main: 'Action réservée à l’appareil principal.',
  password: 'Mot de passe actuel incorrect.', denied: 'Identifiant, mot de passe ou code incorrect.', retry: 'Le compte a changé. Actualisez cette page.',
}
/** Le serveur n'a pas répondu : rien n'est confirmé. À distinguer d'un refus. */
export class OfflineError extends Error { constructor() { super('Connexion au budget partagé impossible. Vérifiez Internet puis réessayez. Rien n’a été enregistré.') } }
export const LOCK_EVENT = 'dklock'

export interface Device { id: string; label: string; main: boolean; me: boolean }
interface Reply { error?: string; first?: boolean; salt?: string; blob?: string; token?: string; rev?: number; owner?: boolean; expiry?: number; devices?: Device[] }
async function call(body: Record<string, unknown>): Promise<Reply> {
  let status: number, reply: Reply
  try {
    // text/plain : requête simple, sans échange préalable entre domaines.
    const r = await fetch(endpoint(), { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' }, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(18_000) })
    status = r.status; reply = (await r.json()) as Reply
  } catch { throw new OfflineError() }
  if (status === 401 && body.token) window.dispatchEvent(new CustomEvent(LOCK_EVENT, { detail: body.token }))
  if (reply.error === 'conflict') throw new ConflictError(MESSAGES.conflict)
  if (reply.error && MESSAGES[reply.error]) throw new Error(MESSAGES[reply.error])
  if (status >= 400 || reply.error) throw new OfflineError()
  return reply
}

const encoder = new TextEncoder()
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('')
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)).buffer)
async function proof(user: string, password: string, salt: string) {
  const raw = await crypto.subtle.importKey('raw', encoder.encode(user + '|' + password), 'PBKDF2', false, ['deriveBits'])
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: encoder.encode('login:' + salt), iterations: 600_000, hash: 'SHA-256' }, raw, 256))
}
const codeOf = async (code: string) => hex(await crypto.subtle.digest('SHA-256', encoder.encode('activate|' + code)))
/** Format DK1 : celui que lisent déjà les appareils du foyer. */
const lock = async (payload: Payload, key: CryptoKey, salt: string) => JSON.stringify({ ...(await seal(payload, key, salt)), format: 'DK1' })
async function unlock(blob: string, key: CryptoKey): Promise<Payload> {
  let p: Payload
  try { p = (await open(parseSealed(blob), key)) as Payload } catch { throw new PassphraseError('Mot de passe incorrect.') }
  return { ...p, data: checkDoc(p.data) }
}
interface Payload { data: Doc }

/* ---------- Copies chiffrées gardées sur l'appareil ---------- */
const KEEP = 12
type Copy = Omit<Snapshot, 'id'>
let base: Promise<IDBDatabase> | null = null
const db = () => (base ??= new Promise<IDBDatabase>((ok, ko) => {
  const r = indexedDB.open('douk-partage', 1)
  r.onupgradeneeded = () => { r.result.createObjectStore('derniere'); r.result.createObjectStore('copies', { keyPath: 'id', autoIncrement: true }) }
  r.onsuccess = () => ok(r.result); r.onerror = () => { base = null; ko(r.error) }
}))
const got = <T>(r: IDBRequest<T>) => new Promise<T>((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error) })
/** Garde la dernière version connue. L'état précédent est copié une fois par jour et avant tout remplacement. */
async function keep(blob: string, rev: number, reason: string | null) {
  const t = (await db()).transaction(['derniere', 'copies'], 'readwrite'), last = t.objectStore('derniere'), copies = t.objectStore('copies')
  const next: Copy = { ...parseSealed(blob), rev, savedAt: new Date().toISOString(), reason: '' }, old = (await got(last.get('main'))) as Copy | undefined
  if (old && (reason || old.savedAt.slice(0, 10) !== next.savedAt.slice(0, 10))) {
    copies.add({ ...old, reason: reason ?? 'Copie quotidienne' })
    const keys = await got(copies.getAllKeys())
    keys.slice(0, Math.max(0, keys.length - KEEP)).forEach((k) => copies.delete(k))
  }
  last.put(next, 'main')
}
const quietly = (p: Promise<unknown>) => p.catch(() => {})
const lastCopy = async () => (await got((await db()).transaction('derniere').objectStore('derniere').get('main'))) as Copy | undefined
export const sharedCopies = async () => ((await got((await db()).transaction('copies').objectStore('copies').getAll())) as Snapshot[]).reverse()
export const hasOfflineCopy = () => lastCopy().then((c) => !!c, () => false)

/* ---------- Sessions ---------- */
const place = () => 'dk3-device:' + location.pathname.replace(/index.html$/, '')
function deviceId() {
  const known = localStorage.getItem(place())
  if (known) return known
  const id = random()
  localStorage.setItem(place(), id)
  return id
}
export const deviceLabel = () => localStorage.getItem('dk3-label') || (/Android|iPhone/.test(navigator.userAgent) ? 'Téléphone' : 'Ordinateur')

export interface Status { first: boolean; salt: string }
export const status = async (): Promise<Status> => { const r = await call({ action: 'status' }); return { first: !!r.first, salt: r.salt ?? '' } }
export interface Login { user: string; password: string; code: string; label: string; recover: boolean }

export class CloudSession implements Store {
  readonly demo = false
  readonly shared = true
  private constructor(private user: string, private key: CryptoKey, private salt: string, private token: string, private device: string, private payload: Payload, private rev: number, readonly owner: boolean, readonly expiry: number) {}

  static async enter(l: Login, first: boolean): Promise<{ session: CloudSession; doc: Doc }> {
    const user = l.user.trim().toLowerCase(), now = await status()
    if (now.first !== first) throw new Error(MESSAGES.retry)
    const salt = first ? random() : now.salt, device = deviceId(), label = l.label.trim() || 'Appareil', key = await deriveKey(l.password, salt)
    const r = await call({ action: first ? 'setup' : 'login', proof: await proof(user, l.password, salt), salt, device, label,
      ...(first ? { code: await codeOf(l.code.trim()), blob: await lock({ data: emptyDoc() }, key, salt) } : l.recover ? { recover: true, code: await codeOf(l.code.trim()) } : {}) })
    const payload = await unlock(r.blob!, key)
    localStorage.setItem('dk3-label', label)
    await quietly(keep(r.blob!, r.rev!, null))
    return { session: new CloudSession(user, key, salt, r.token!, device, payload, r.rev!, !!r.owner, r.expiry!), doc: payload.data }
  }
  private call = (action: string, more: Record<string, unknown> = {}) => call({ action, token: this.token, device: this.device, ...more })
  owns = (token: unknown) => token === this.token

  /** Relit le serveur. `doc` n'est renseigné que si une version plus récente existe. */
  async pull(): Promise<{ doc: Doc | null; devices: Device[] }> {
    const r = await this.call('read', { rev: this.rev })
    let doc: Doc | null = null
    if (r.blob && r.rev! > this.rev) {
      const p = await unlock(r.blob, this.key)
      if (r.rev! > this.rev) { this.payload = p; this.rev = r.rev!; doc = p.data; await quietly(keep(r.blob, r.rev!, null)) }
    }
    return { doc, devices: r.devices ?? [] }
  }
  /** Ne rend la main qu'après confirmation du serveur, qui refuse une version dépassée. */
  async save(doc: Doc, reason: string | null = null): Promise<void> {
    const payload = { ...this.payload, data: doc }, blob = await lock(payload, this.key, this.salt)
    const r = await this.call('save', { rev: this.rev, blob })
    this.payload = payload; this.rev = r.rev!
    await quietly(keep(blob, r.rev!, reason))
  }
  async reload(): Promise<Doc> { await this.pull(); return this.payload.data }
  async changePassphrase(current: string, next: string): Promise<void> {
    if (!this.owner) throw new Error(MESSAGES.main)
    if (current === next) throw new Error('Choisissez un nouveau mot de passe.')
    const salt = random(), key = await deriveKey(next, salt), blob = await lock(this.payload, key, salt)
    const r = await this.call('change', { proof: await proof(this.user, current, this.salt), newSalt: salt, newProof: await proof(this.user, next, salt), blob, rev: this.rev })
    this.key = key; this.salt = salt; this.rev = r.rev!
    await quietly(keep(blob, r.rev!, null))
  }
  removeDevice = (id: string) => this.call('remove', { id })
  copies = sharedCopies
  end() { void quietly(this.call('logout')) }
}

/** Sans Internet : la dernière version connue s'ouvre en lecture seule. Rien n'est mis en attente, pour ne jamais écraser l'autre appareil. */
export class OfflineSession implements Store {
  readonly demo = false
  readonly readonly = true
  private constructor(private doc: Doc) {}
  static async enter(password: string): Promise<{ session: OfflineSession; doc: Doc; date: string }> {
    const c = await lastCopy()
    if (!c) throw new Error('Aucune copie sur cet appareil.')
    const { data } = await unlock(JSON.stringify(c), await deriveKey(password, c.salt))
    return { session: new OfflineSession(data), doc: data, date: c.savedAt }
  }
  async save(): Promise<void> { throw new Error('Consultation hors connexion : reconnectez-vous pour enregistrer.') }
  async reload() { return this.doc }
  async changePassphrase(): Promise<void> { throw new Error('Reconnectez-vous pour changer le mot de passe.') }
}
