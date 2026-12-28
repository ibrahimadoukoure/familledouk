/// <reference types="vite/client" />
/**
 * Budget partagé entre appareils. Le budget est chiffré ici, avec une clé dérivée du mot de passe commun :
 * le serveur ne reçoit que le texte chiffré, une preuve dérivée séparément et le nom donné à l'appareil.
 * L'adresse du serveur est fixée à la construction (VITE_SYNC_URL) ; sans elle, ce mode n'est pas proposé.
 * Le code du serveur ne fait pas partie de ce dépôt : ce fichier ne garantit que le côté application.
 */
import { holdStorage } from './remember'
import { checkDoc } from '../domain/check'
import { emptyDoc } from '../domain/defaults'
import { keepNewer, merge } from '../domain/merge'
import type { Doc } from '../domain/types'
import { deriveKey, open, parseSealed, seal, type Sealed } from './crypto'
import { checkOrRescue, ConflictError, FullError, orFull, PassphraseError, type Snapshot, type Store } from './vault'

const SERVER: string = import.meta.env.VITE_SYNC_URL ?? ''
export const shareable = SERVER !== ''
const endpoint = () => (['localhost', '127.0.0.1'].includes(location.hostname) ? '' : SERVER) + '/api/sync'

const MESSAGES: Record<string, string> = {
  limit: 'Quatre appareils sont déjà connectés à ce budget.', wait: 'Trop de tentatives. Réessayez dans une minute.',
  conflict: 'Le budget a été modifié sur un autre appareil.', size: 'Le budget dépasse la capacité de stockage. Exportez une sauvegarde.', main: 'Action réservée à l’appareil principal.',
  password: 'Mot de passe actuel incorrect.', denied: 'Identifiant, mot de passe ou code incorrect.', retry: 'Le compte a changé. Actualisez cette page.',
}
/** Le serveur n'a pas répondu : rien n'est confirmé. À distinguer d'un refus. */
export class OfflineError extends Error { constructor() { super('Connexion au budget partagé impossible. Vérifiez Internet puis réessayez. Rien n’a été enregistré.') } }
/** Le serveur a répondu, mais par une erreur que l'application ne connaît pas. La saisie attend comme hors ligne ; l'écran dit la vraie cause. */
export class ServerError extends OfflineError { constructor(readonly code: string) { super(); this.message = `Le serveur du foyer a répondu par une erreur (${code}). Rien n’a été enregistré.` } }
/** Le serveur du foyer n'accepte que quatre appareils. Seul l'appareil principal, ou le code d'activation, peut libérer une place. */
export class FullHouseError extends Error { constructor() { super(MESSAGES.limit) } }
export const LOCK_EVENT = 'dklock'

/**
 * Le serveur a refusé cet appareil : retiré, ou mot de passe changé. La copie locale ne s'ouvre plus sans une nouvelle connexion acceptée.
 * Une panne de réseau ne pose jamais ce repère. Rien n'est effacé : les saisies en attente restent chiffrées sur l'appareil.
 */
const REFUSED = 'dk3-refuse'
const mark = (on: boolean) => { try { if (on) localStorage.setItem(REFUSED, '1'); else localStorage.removeItem(REFUSED) } catch { /* stockage refusé */ } }
export const refused = () => { try { return localStorage.getItem(REFUSED) === '1' } catch { return false } }

export interface Device { id: string; label: string; main: boolean; me: boolean }
interface Reply { error?: string; first?: boolean; salt?: string; blob?: string; token?: string; rev?: number; owner?: boolean; expiry?: number; devices?: Device[] }
async function call(body: Record<string, unknown>): Promise<Reply> {
  let status: number, reply: Reply
  try {
    // text/plain : requête simple, sans échange préalable entre domaines.
    const r = await fetch(endpoint(), { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' }, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(18_000) })
    status = r.status; reply = (await r.json()) as Reply
  } catch { throw new OfflineError() }
  if (status === 401 && body.token && body.action !== 'logout') { mark(true); window.dispatchEvent(new CustomEvent(LOCK_EVENT, { detail: body.token })) }
  // Appareil refusé : ce qu'il venait d'enregistrer reste en attente, chiffré, et partira à sa prochaine connexion.
  if (status === 401 && body.token && reply.error !== 'password') throw new ServerError('appareil déconnecté')
  if (reply.error === 'conflict') throw new ConflictError(MESSAGES.conflict)
  if (reply.error === 'limit') throw new FullHouseError()
  if (reply.error && MESSAGES[reply.error]) throw new Error(MESSAGES[reply.error])
  if (status >= 400 || reply.error) throw new ServerError([status, reply.error].filter(Boolean).join(', ').slice(0, 60))
  if (body.token && body.action !== 'logout') mark(false)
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
async function decode(blob: string, key: CryptoKey): Promise<Payload> {
  try { return (await open(parseSealed(blob), key)) as Payload } catch { throw new PassphraseError('Mot de passe incorrect.') }
}
async function unlock(blob: string, key: CryptoKey): Promise<Payload> { const p = await decode(blob, key); return { ...p, data: checkDoc(p.data) } }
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
export const hasOfflineCopy = () => refused() ? Promise.resolve(false) : lastCopy().then((c) => !!c, () => false)

/* ---------- Sessions ---------- */
const place = () => 'dk3-device:' + location.pathname.replace(/index.html$/, '')
function deviceId() {
  // L'application vivait dans « v2/ » : un appareil déjà autorisé garde son identité, sans occuper une seconde place.
  const known = localStorage.getItem(place()) ?? localStorage.getItem(place() + 'v2/')
  const id = known ?? random()
  localStorage.setItem(place(), id)
  return id
}
export const deviceLabel = () => localStorage.getItem('dk3-label') || (/Android|iPhone/.test(navigator.userAgent) ? 'Téléphone' : 'Ordinateur')

export interface Status { first: boolean; salt: string }
export const status = async (): Promise<Status> => { const r = await call({ action: 'status' }); return { first: !!r.first, salt: r.salt ?? '' } }
export interface Login { user: string; password: string; code: string; label: string; recover: boolean }

/* ---------- Saisies en attente ---------- */
/**
 * Sans réseau, le budget modifié et la dernière version confirmée par le serveur sont gardés chiffrés sur l'appareil.
 * Au retour du réseau, `merge` compare les deux à la version du serveur : renvoyer deux fois la même saisie n'ajoute rien.
 */
interface Waiting { data: Doc; base: Doc; count: number }
const PREFIX = 'attente:'
const slotOf = (salt: string) => PREFIX + salt + ':' + crypto.randomUUID()
const drawer = async (mode: IDBTransactionMode) => (await db()).transaction('derniere', mode)
const settled = (t: IDBTransaction) => new Promise<void>((ok, ko) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => ko(t.error ?? new Error('Stockage indisponible.')) })
async function park(slot: string, w: Waiting, key: CryptoKey, salt: string, replaces: string[] = []) {
  const sealed = await seal(w, key, salt), t = await drawer('readwrite'), done = settled(t), s = t.objectStore('derniere')
  done.catch(() => {})
  try { s.put(sealed, slot); replaces.filter((k) => k !== slot).forEach((k) => s.delete(k)); await done } catch (e) { throw orFull(e) }
}
async function discard(slots: string[]) { if (!slots.length) return; const t = await drawer('readwrite'), done = settled(t); slots.forEach((k) => t.objectStore('derniere').delete(k)); await done }
const waitingSlots = async () => ((await got((await drawer('readonly')).objectStore('derniere').getAllKeys())) as string[]).filter((k) => String(k).startsWith(PREFIX))
async function readWaiting(slot: string, key: CryptoKey): Promise<Waiting> {
  const w = (await open((await got((await drawer('readonly')).objectStore('derniere').get(slot))) as Sealed, key)) as Waiting
  return { data: checkDoc(w.data), base: checkDoc(w.base), count: w.count }
}
/** Saisies chiffrées avec un ancien mot de passe : elles attendent celui-ci, rien n'est effacé. */
const olderSlots = async (salt: string) => (await waitingSlots()).filter((k) => !k.startsWith(PREFIX + salt + ':'))

const now = () => new Date().toISOString()
/** Reprend toutes les saisies en attente lisibles avec cette clé. */
async function gather(key: CryptoKey, salt: string, from: Doc): Promise<{ doc: Doc; count: number; slots: string[]; notes: string[] }> {
  let doc = from, count = 0
  const slots: string[] = [], notes: string[] = []
  for (const slot of (await waitingSlots()).filter((k) => k.startsWith(PREFIX + salt + ':'))) {
    const w = await readWaiting(slot, key), m = merge(w.base, w.data, doc, now())
    doc = m.doc; count += w.count; slots.push(slot); notes.push(...m.notes)
  }
  return { doc, count, slots, notes }
}

export interface Pulled { doc: Doc | null; devices: Device[]; sent: number; notes: string[] }
export class CloudSession implements Store {
  readonly demo = false
  readonly shared = true
  /** Dernière version confirmée par le serveur. `local` y ajoute les saisies en attente. */
  private base: Doc
  private local: Doc
  private slot: string
  private slots: string[] = []
  waiting = 0
  /** À montrer une fois au foyer : fiches modifiées sur deux appareils, saisies reprises. */
  notes: string[] = []
  private constructor(private user: string, private key: CryptoKey, private salt: string, private token: string, private device: string, private payload: Payload, private rev: number, readonly owner: boolean, readonly expiry: number) {
    this.base = this.local = payload.data
    this.slot = slotOf(salt)
  }
  /** Un seul échange à la fois : une lecture ne peut pas se glisser au milieu d'un enregistrement. */
  private queue: Promise<unknown> = Promise.resolve()
  private alone<T>(fn: () => Promise<T>): Promise<T> { const p = this.queue.then(fn, fn); this.queue = p.catch(() => {}); return p }

  static async enter(l: Login, first: boolean, start: Doc = emptyDoc()): Promise<{ session: CloudSession; doc: Doc }> {
    const user = l.user.trim().toLowerCase(), state = await status()
    if (state.first !== first) throw new Error(MESSAGES.retry)
    const salt = first ? random() : state.salt, device = deviceId(), label = l.label.trim() || 'Appareil'
    const [key, proved] = await Promise.all([deriveKey(l.password, salt), proof(user, l.password, salt)])
    const r = await call({ action: first ? 'setup' : 'login', proof: proved, salt, device, label,
      ...(first ? { code: await codeOf(l.code.trim()), blob: await lock({ data: start }, key, salt) } : l.recover ? { recover: true, code: await codeOf(l.code.trim()) } : {}) })
    const found = await decode(r.blob!, key), before = await lastCopy().catch(() => undefined)
    const data = await checkOrRescue(found.data, l.password, async () => [...(before ? [before] : []), ...await sharedCopies()], async (doc) => {
      mark(false); localStorage.setItem('dk3-label', label)
      await quietly(keep(r.blob!, r.rev!, null))
      const session = new CloudSession(user, key, salt, r.token!, device, { ...found, data: doc }, r.rev!, !!r.owner, r.expiry!)
      await session.save(doc, 'Version illisible')
      return { session, doc: session.local }
    }), payload = { ...found, data }
    // Ce que cet appareil connaissait déjà, pour repérer un champ effacé par une version plus ancienne.
    const known = before?.salt === salt ? await unlock(JSON.stringify(before), key).then((p) => p.data, () => null) : null
    mark(false)
    localStorage.setItem('dk3-label', label); holdStorage()
    await quietly(keep(r.blob!, r.rev!, null))
    const session = new CloudSession(user, key, salt, r.token!, device, payload, r.rev!, !!r.owner, r.expiry!)
    if (known) { const g = keepNewer(known, payload.data, now()); session.local = g.doc; session.notes.push(...g.notes) }
    await session.alone(() => session.resume())
    return { session, doc: session.local }
  }
  /** Saisies faites hors connexion et pas encore reçues par le serveur. Un échec les laisse en place. */
  private async resume() {
    try {
      const g = await gather(this.key, this.salt, this.local)
      if (g.slots.length) {
        this.local = g.doc; this.waiting = g.count; this.slots = g.slots; this.notes.push(...g.notes)
        const n = g.count
        await this.push()
        this.notes.unshift(n > 1 ? `${n} saisies faites hors connexion ont été envoyées.` : 'La saisie faite hors connexion a été envoyée.')
      }
    } catch (e) { if (!(e instanceof OfflineError)) this.notes.push('Des saisies faites hors connexion n’ont pas pu être reprises. Elles restent gardées sur cet appareil. ' + (e instanceof Error ? e.message : '')) }
    if ((await olderSlots(this.salt).catch(() => [])).length) this.notes.push('Des saisies faites hors connexion attendent l’ancien mot de passe. Ouvrez « Appareils » pour les récupérer.')
  }
  private call = (action: string, more: Record<string, unknown> = {}) => call({ action, token: this.token, device: this.device, ...more })
  owns = (token: unknown) => token === this.token

  /** Lit le serveur et y raccorde les saisies en attente. */
  private async read(): Promise<{ changed: boolean; devices: Device[] }> {
    const r = await this.call('read', { rev: this.rev })
    if (!r.blob || r.rev! <= this.rev) return { changed: false, devices: r.devices ?? [] }
    const p = await unlock(r.blob, this.key), before = this.local, g = keepNewer(this.base, p.data, now())
    const m = this.local === this.base ? g : merge(this.base, this.local, g.doc, now())
    if (m !== g) this.notes.push(...g.notes)
    this.payload = p; this.rev = r.rev!; this.base = p.data; this.local = m.doc; this.notes.push(...m.notes)
    await quietly(keep(r.blob, r.rev!, null))
    return { changed: this.local !== before, devices: r.devices ?? [] }
  }
  /** Envoie `local`. Si un autre appareil a écrit entre-temps, fusionne puis recommence. */
  private async push(reason: string | null = null): Promise<void> {
    for (let i = 0; ; i++) {
      const doc = this.local, payload = { ...this.payload, data: doc }, blob = await lock(payload, this.key, this.salt)
      try {
        const r = await this.call('save', { rev: this.rev, blob })
        this.payload = payload; this.rev = r.rev!; this.base = doc; this.waiting = 0
        await quietly(keep(blob, r.rev!, reason))
        await quietly(discard([this.slot, ...this.slots])); this.slots = []
        return
      } catch (e) { if (!(e instanceof ConflictError) || reason || i > 3) throw e }
      await this.read()
    }
  }
  /** Relit le serveur et envoie ce qui attend. `doc` n'est renseigné que si le budget affiché doit changer. */
  pull(): Promise<Pulled> {
    return this.alone(async () => {
      const shown = this.local, n = this.waiting, r = await this.read()
      if (this.local !== this.base) await this.push()
      else if (this.waiting) { this.waiting = 0; await quietly(discard([this.slot, ...this.slots])); this.slots = [] }
      return { doc: this.local === shown ? null : this.local, devices: r.devices, sent: n - this.waiting, notes: this.notes.splice(0) }
    })
  }
  /**
   * Enregistre `doc`, calculé à partir de `from`. Rend la version retenue : fusionnée si un autre appareil a écrit entre-temps.
   * Sans réponse du serveur, la saisie est gardée chiffrée sur l'appareil et `waiting` augmente.
   * Avec `reason`, tout le budget est remplacé : ni fusion ni attente.
   */
  save(doc: Doc, reason: string | null = null, from: Doc = this.local): Promise<Doc> {
    return this.alone(async () => {
      const before = this.local
      if (reason && (from !== before || this.waiting)) throw new ConflictError(MESSAGES.conflict)
      try { this.local = from === before ? doc : this.absorb(merge(from, doc, before, now())) } catch { throw new ConflictError(MESSAGES.conflict) }
      try {
        // Déjà hors ligne : inutile de faire attendre, la prochaine synchronisation enverra tout.
        if (this.waiting) await this.hold()
        else {
          // Gardée sur l'appareil avant l'envoi : si le téléphone se ferme avant la réponse, la saisie repart à la prochaine connexion.
          if (!reason) await quietly(park(this.slot, { data: this.local, base: this.base, count: 1 }, this.key, this.salt))
          await this.push(reason)
        }
      } catch (e) {
        if (reason || !(e instanceof OfflineError)) { if (!this.waiting) await quietly(discard([this.slot])); this.local = this.waiting ? before : this.base; throw e instanceof OfflineError || e instanceof ConflictError || !(e instanceof Error) ? e : e.message.startsWith('Données incohérentes') ? new ConflictError(MESSAGES.conflict) : e }
        try { await this.hold() } catch (full) { this.local = this.waiting ? before : this.base; throw full instanceof FullError ? full : e }
      }
      return this.local
    })
  }
  private absorb = (m: { doc: Doc; notes: string[] }) => { this.notes.push(...m.notes); return m.doc }
  private async hold() {
    await park(this.slot, { data: this.local, base: this.base, count: this.waiting + 1 }, this.key, this.salt, this.slots)
    this.slots = []; this.waiting++
  }
  /** Après un refus : la version du serveur, plus les saisies encore en attente. */
  reload(): Promise<Doc> { return this.alone(async () => { await this.read(); return this.local }) }
  /** Oublie les saisies en attente qui ne peuvent pas être réunies au budget partagé. */
  forget(): Promise<Doc> { return this.alone(async () => { await discard((await waitingSlots()).filter((k) => k.startsWith(PREFIX + this.salt + ':'))); this.slots = []; this.waiting = 0; this.local = this.base; await quietly(this.read()); return this.local }) }

  /** Saisies chiffrées avec un ancien mot de passe. */
  older = () => olderSlots(this.salt)
  recover(password: string): Promise<Doc> {
    return this.alone(async () => {
      let found = 0
      const slots = await olderSlots(this.salt)
      for (const slot of slots) {
        let w: Waiting
        try { w = await readWaiting(slot, await deriveKey(password, slot.slice(PREFIX.length, slot.lastIndexOf(':')))) } catch { continue }
        this.local = this.absorb(merge(w.base, w.data, this.local, now())); found += w.count
        await park(this.slot, { data: this.local, base: this.base, count: this.waiting + w.count }, this.key, this.salt, [slot]); this.waiting += w.count
      }
      if (!found) throw new PassphraseError('Ce mot de passe n’ouvre pas les saisies en attente.')
      try { await this.push() } catch (e) { if (!(e instanceof OfflineError)) throw e }
      return this.local
    })
  }
  changePassphrase(current: string, next: string): Promise<void> {
    return this.alone(async () => {
      if (!this.owner) throw new Error(MESSAGES.main)
      if (current === next) throw new Error('Choisissez un nouveau mot de passe.')
      if (this.waiting) await this.push()
      const salt = random(), [key, before, after] = await Promise.all([deriveKey(next, salt), proof(this.user, current, this.salt), proof(this.user, next, salt)])
      const blob = await lock(this.payload, key, salt), r = await this.call('change', { proof: before, newSalt: salt, newProof: after, blob, rev: this.rev })
      this.key = key; this.salt = salt; this.rev = r.rev!; this.slot = slotOf(salt)
      await quietly(keep(blob, r.rev!, null))
    })
  }
  removeDevice = (id: string) => this.call('remove', { id })
  /** Déconnecte tous les autres appareils. Ce qui attend ici est d'abord envoyé ; ce qui attend chez eux y reste, chiffré, jusqu'à leur reconnexion. */
  async removeOthers(): Promise<number> {
    if (!this.owner) throw new Error(MESSAGES.main)
    const others = (await this.pull()).devices.filter((d) => !d.me)
    for (const d of others) await this.removeDevice(d.id)
    return others.length
  }
  copies = sharedCopies
  end() { void this.alone(() => quietly(this.call('logout'))) }
}

/**
 * Application ouverte sans Internet : la dernière version reçue, plus les saisies en attente.
 * Rien ne part d'ici : l'envoi demande l'identifiant et se fait à la connexion suivante.
 */
export class OfflineSession implements Store {
  readonly demo = false
  readonly offline = true
  private slot: string
  private constructor(private key: CryptoKey, private salt: string, private base: Doc, private doc: Doc, public waiting: number, private slots: string[], readonly notes: string[]) { this.slot = slotOf(salt) }
  static async enter(password: string): Promise<{ session: OfflineSession; doc: Doc }> {
    if (refused()) throw new Error('Le foyer a fermé l’accès de cet appareil. Reconnectez-vous avec Internet pour l’ouvrir à nouveau.')
    const c = await lastCopy()
    if (!c) throw new Error('Aucune copie sur cet appareil.')
    const key = await deriveKey(password, c.salt), { data } = await unlock(JSON.stringify(c), key), g = await gather(key, c.salt, data)
    return { session: new OfflineSession(key, c.salt, data, g.doc, g.count, g.slots, g.notes), doc: g.doc }
  }
  async save(doc: Doc, reason: string | null = null): Promise<Doc> {
    if (reason) throw new Error('Remplacer tout le budget demande une connexion.')
    await park(this.slot, { data: doc, base: this.base, count: this.waiting + 1 }, this.key, this.salt, this.slots)
    this.slots = []; this.waiting++; this.doc = doc
    return doc
  }
  async reload() { return this.doc }
  async changePassphrase(): Promise<void> { throw new Error('Reconnectez-vous pour changer le mot de passe.') }
}
