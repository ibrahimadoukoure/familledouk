import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { deriveKey, newSalt, open, seal } from '../../src/services/crypto'

it('Coffre : lit le format actuel et un contenu compressé, écrit toujours le format actuel', async () => {
  const salt = newSalt(), key = await deriveKey('phrase fictive', salt), value = { data: 'é'.repeat(50) }
  const now = await seal(value, key, salt)
  expect(await open(now, key)).toEqual(value)
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(now.iv, 'base64') }, key, Buffer.from(now.cipher, 'base64')))
  expect(plain[0]).toBe('{'.charCodeAt(0))
  const iv = crypto.getRandomValues(new Uint8Array(12)), zip = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new Uint8Array(gzipSync(JSON.stringify(value)))))
  expect(await open({ ...now, iv: Buffer.from(iv).toString('base64'), cipher: Buffer.from(zip).toString('base64') }, key)).toEqual(value)
})
