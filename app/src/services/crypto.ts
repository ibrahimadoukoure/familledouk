/** Chiffrement AES-GCM 256, clé dérivée par PBKDF2-SHA-256 (600 000 itérations). Lit aussi les fichiers DK1 de la version 1. */
export interface Sealed { format: 'DK1' | 'DK2'; salt: string; iv: string; cipher: string }

const encoder = new TextEncoder()
const toB64 = (u: Uint8Array) => {
  let s = ''
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192))
  return btoa(s)
}
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export const newSalt = () => toB64(crypto.getRandomValues(new Uint8Array(16)))

export async function deriveKey(passphrase: string, salt: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(salt), iterations: 600_000 }, raw,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
export async function seal(value: unknown, key: CryptoKey, salt: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(value)))
  return { format: 'DK2', salt, iv: toB64(iv), cipher: toB64(new Uint8Array(cipher)) }
}
/** Un contenu compressé (gzip) est accepté en lecture. L'écriture reste non compressée tant que des appareils en version 3.1 peuvent lire le même budget. */
async function text(plain: ArrayBuffer): Promise<string> {
  const u = new Uint8Array(plain)
  return u[0] === 0x1f && u[1] === 0x8b ? new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(plain)
}
export async function open(sealed: Sealed, key: CryptoKey): Promise<unknown> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(sealed.iv) }, key, fromB64(sealed.cipher))
  return JSON.parse(await text(plain))
}
export function parseSealed(text: string): Sealed {
  const s = JSON.parse(text) as Sealed
  if ((s.format !== 'DK1' && s.format !== 'DK2') || ![s.salt, s.iv, s.cipher].every((x) => typeof x === 'string')) throw new Error('Format inconnu')
  return s
}
