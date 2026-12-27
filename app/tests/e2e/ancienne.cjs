/**
 * Anciennes adresses et données de la version 1 : « v2/ » mène à la page courante sans en garder de copie, et les données laissées
 * dans le navigateur sont rendues dans un fichier .dk que l'application sait lire. Rien n'est effacé. Données fictives.
 */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto').webcrypto, assert = require('assert'), { chromium } = require('playwright')
const root = path.join(__dirname, '../../..'), KEY = 'budget-local-v2:/familledouk/', PASS = 'ancien-mot-de-passe-fictif'
const b64 = (u) => Buffer.from(u).toString('base64'), from = (s) => Buffer.from(s, 'base64')
const derive = async (pass, salt) => crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, await crypto.subtle.importKey('raw', Buffer.from(pass), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
const unlock = async (text, pass) => { const s = JSON.parse(text); return JSON.parse(Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: from(s.iv) }, await derive(pass, from(s.salt)), from(s.cipher))).toString()) }
const lock = async (value, pass) => { const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)); return JSON.stringify({ format: 'DK1', salt: b64(salt), iv: b64(iv), cipher: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await derive(pass, salt), Buffer.from(JSON.stringify(value))))) }) }
;(async () => {
    const server = http.createServer((q, r) => {
    if (q.url === '/api/sync') { r.setHeader('content-type', 'application/json'); return r.end('{"first":true}') }
    const u = q.url.split('?')[0], f = path.join(root, u.replace('/familledouk/', '') + (u.endsWith('/') ? 'index.html' : ''))
    if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() }
    r.setHeader('content-type', f.endsWith('html') ? 'text/html; charset=utf-8' : f.endsWith('js') ? 'text/javascript' : 'application/octet-stream'); r.end(fs.readFileSync(f))
  }).listen(0)
  const app = `http://localhost:${server.address().port}/familledouk/`, url = app, browser = await chromium.launch(), problems = []
  const open = async () => { const c = await browser.newContext({ viewport: { width: 360, height: 740 }, acceptDownloads: true }), p = await c.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => m.type() === 'error' && problems.push(m.text())); await p.goto(url); return p }
  // Les anciennes adresses en « v2/ » ramènent à l'adresse courte.
  { const q = await open(); await q.goto(app + 'v2/'); await q.waitForURL(app); await q.context().close(); console.log('RÉUSSI | l’adresse v2/ renvoie à l’adresse courte')
    const r = await open(); await r.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true })); await r.goto(app + 'v2/'); await r.waitForSelector('.dkgate')
    if (!r.url().endsWith('/v2/')) throw new Error('icône installée déplacée'); assert.equal(await r.locator('.version').innerText(), await (async () => { const q = await open(); const v = await q.locator('.version').innerText(); await q.context().close(); return v })())
    // Hors connexion, l'icône installée s'ouvre encore.
    await r.evaluate(async () => { const k = await navigator.serviceWorker.register(new URL('sw.js', location.href).href); await navigator.serviceWorker.ready; return !!k }); await r.goto(app + 'v2/'); await r.waitForSelector('.dkgate'); await r.goto(app + 'v2/'); await r.waitForSelector('.dkgate'); await r.context().setOffline(true); await r.goto(app + 'v2/'); await r.waitForSelector('.dkgate'); problems.length = 0
    await r.context().close(); console.log('RÉUSSI | une icône installée sur v2/ reste sur place, dans la version courante, même hors connexion') }
  let p = await open(); await p.waitForSelector('.dkgate'); assert.equal(await p.locator('.dkold').count(), 0); console.log('RÉUSSI | sans anciennes données : rien n’est proposé')
  // Appareil avec un ancien budget.
  const old = (await unlock(fs.readFileSync(path.join(__dirname, '../fixtures/sauvegarde-v1-fictive.json'), 'utf8'), 'sauvegarde-fictive')).data
  const vault = await lock({ rev: 4, data: old, identity: { fictif: true } }, PASS)
  p = await open(); await p.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, vault]); await p.goto(url); await p.locator('.dkold summary').click()
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/ancienne.png' })
  await p.getByLabel('Ancien mot de passe').fill('faux'); await p.getByRole('button', { name: 'Créer le fichier de sauvegarde' }).click(); await p.getByText('Mot de passe incorrect').waitFor(); console.log('RÉUSSI | mauvais mot de passe refusé')
  await p.getByLabel('Ancien mot de passe').fill(PASS); const wait = p.waitForEvent('download'); await p.getByRole('button', { name: 'Créer le fichier de sauvegarde' }).click(); const file = await (await wait).path(); await p.getByText('Fichier créé').waitFor()
  const out = await unlock(fs.readFileSync(file, 'utf8'), PASS); assert.deepEqual(out.data, old); assert.deepEqual(Object.keys(out).sort(), ['data', 'date', 'type'])
  assert.equal(await p.evaluate((k) => localStorage.getItem(k), KEY), vault); console.log('RÉUSSI | fichier identique aux anciennes données, rien d’effacé, identité non reprise')
  // Le fichier s'ouvre dans l'application publiée à côté.
  const copy = file + '.dk'; fs.copyFileSync(file, copy); await p.getByRole('button', { name: 'Ouvrir le budget gardé sur cet appareil' }).click()
  await p.getByLabel('Phrase secrète').fill('phrase fictive longue'); await p.getByLabel('Confirmer').fill('phrase fictive longue'); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor()
  await p.locator('.tabs button', { hasText: 'Menu' }).click(); await p.locator('dialog button', { hasText: 'Réglages' }).click(); await p.getByRole('button', { name: 'Restaurer', exact: true }).click()
  const d = p.locator('dialog[open]'); await d.getByLabel('Fichier', { exact: true }).setInputFiles(copy); await d.getByLabel('Phrase secrète').fill(PASS); await d.getByRole('button', { name: 'Ouvrir le fichier' }).click(); await d.getByRole('button', { name: 'Vérifier la reprise' }).click(); await d.getByText(/totaux comparés à l’ancien calcul, sans écart/).waitFor(); await d.getByRole('button', { name: 'Remplacer par cette sauvegarde' }).click(); await d.waitFor({ state: 'detached' })
  assert.equal(await p.evaluate((k) => localStorage.getItem(k), KEY), vault); console.log('RÉUSSI | repris dans l’application, totaux identiques, anciennes données toujours en place')
  assert.deepEqual(problems, []); console.log('RÉUSSI | aucune erreur ni violation de la politique de sécurité')
  await browser.close(); server.close()
})().catch((e) => { console.error('ÉCHOUÉ', e); process.exit(1) })
