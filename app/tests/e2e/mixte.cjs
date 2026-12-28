/**
 * Deux versions reliées au même foyer : un téléphone resté en version précédente (ANCIEN=dossier) et un autre à jour (ROOT=dossier).
 * Budget partagé, avec un serveur FICTIF qui imite les réponses attendues par l'application.
 * Il ne prouve rien sur le vrai serveur : seul le côté application est vérifié.
 * Construire d'abord : VITE_SYNC_URL=https://exemple.invalid npx vite build --outDir /tmp/partage ; puis ROOT=/tmp/partage node tests/e2e/partage.cjs
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert'), crypto = require('crypto')
const root = process.env.ROOT, PASS = 'mot de passe fictif', CODE = 'code-fictif', LOCAL = 'phrase locale fictive', sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const state = { home: null, devices: [], down: false, mute: false, broken: false, seen: [] }
function api(b) {
  const h = state.home, d = state.devices.find((x) => x.token && x.token === b.token), main = () => (d?.main ? null : [403, { error: 'main' }])
  if (b.action === 'status') return [200, { first: !h, salt: h?.salt }]
  if (b.action === 'setup' || b.action === 'login') {
    if (b.action === 'setup') { if (b.code !== sha('activate|' + CODE)) return [403, { error: 'denied' }]; state.home = { salt: b.salt, proof: b.proof, blob: b.blob, rev: 1 } } else if (b.proof !== h.proof) return [403, { error: 'denied' }]
    if (b.recover) { if (b.code !== sha('activate|' + CODE)) return [403, { error: 'denied' }]; state.devices = [] }
    let x = state.devices.find((k) => k.id === b.device)
    if (!x) { if (state.devices.length >= 4) return [403, { error: 'limit' }]; x = { id: b.device, main: !state.devices.length }; state.devices.push(x) }
    x.label = b.label; x.token = crypto.randomUUID()
    return [200, { blob: state.home.blob, rev: state.home.rev, token: x.token, owner: x.main, expiry: Date.parse('2027-01-01') }]
  }
  if (!d) return [401, { error: 'denied' }]
  if (b.action === 'read') return [200, { rev: h.rev, ...(h.rev > b.rev ? { blob: h.blob } : {}), devices: state.devices.map((x) => ({ id: x.id, label: x.label, main: x.main, me: x === d })) }]
  if (b.action === 'save' && state.broken) return [507, { error: 'stockage' }]
  if (b.action === 'save') { if (b.rev !== h.rev) return [409, { error: 'conflict' }]; h.blob = b.blob; h.rev++; return [200, { rev: h.rev }] }
  if (b.action === 'change') { if (main()) return main(); if (b.proof !== h.proof) return [403, { error: 'password' }]; Object.assign(h, { salt: b.newSalt, proof: b.newProof, blob: b.blob, rev: h.rev + 1 }); state.devices = [d]; return [200, { rev: h.rev }] }
  if (b.action === 'remove') { if (main()) return main(); state.devices = state.devices.filter((x) => x.id !== b.id); return [200, {}] }
  if (b.action === 'logout') { d.token = null; return [200, {}] }
  return [400, { error: 'server' }]
}
const results = []
const test = async (n, f) => { try { await f(); results.push(['RÉUSSI', n]) } catch (e) { results.push(['ÉCHOUÉ', n, String(e.message).split('\n').slice(0, 4).join(' ')]) } }
;(async () => {
  const server = http.createServer((q, r) => {
    if (q.url === '/api/sync') { if (state.down) return q.socket.destroy(); let t = ''; q.on('data', (c) => (t += c)).on('end', () => { state.seen.push(t); const body = JSON.parse(t), [s, x] = api(body); if (state.mute && body.action === 'save') return q.socket.destroy(); r.statusCode = s; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(x)) }); return }
    if (q.url === '/version.json' && state.version) { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ version: state.version })) }
    const old = q.url.startsWith('/ancienne/'); if (old) q.url = q.url.slice(9); const f = path.join(old ? process.env.ANCIEN : root, q.url === '/' ? 'index.html' : path.basename(q.url)); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() } r.setHeader('content-type', f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'); r.end(fs.readFileSync(f))
  }).listen(0)
  const url = `http://localhost:${server.address().port}/`, browser = await chromium.launch(), errors = [], outside = []
  const open = async (sub = '') => { const c = await browser.newContext({ viewport: { width: 390, height: 844 } }); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') }); const p = await c.newPage(); p.setDefaultTimeout(5000); p.on('dialog', (d) => { errors.push('boîte du navigateur : ' + d.message()); void d.accept() }); p.on('pageerror', (e) => errors.push(e.message)); p.on('request', (q) => q.url().startsWith('http') && !q.url().startsWith(url) && outside.push(q.url())); await p.goto(url + sub); return p }
  const login = async (p, pass, label, user = 'Foyer') => { await p.getByLabel('Identifiant').fill(user); await p.getByLabel('Mot de passe', { exact: true }).fill(pass); if (label) await p.getByLabel('Nom de cet appareil').fill(label); await p.getByRole('button', { name: 'Se connecter' }).click() }
  const flat = (s) => s.replace(/[\s\u00a0\u202f]+/g, ' ')
  const spend = async (p, n, t) => { await p.locator('.tabs .plus').click(); await p.getByRole('button', { name: 'Dépense payée' }).click(); await p.locator('dialog [name=amount]').fill(n); await p.locator('dialog [name=categoryId]').selectOption('cat-divers'); await p.locator('dialog [name=title]').fill(t) }
  const answer = async (p, name) => { const q = p.locator('dialog.ask'); await q.getByRole('button', { name, exact: true }).click(); await q.waitFor({ state: 'detached' }) }
  const times = (t, w) => t.split(w).length - 1
  const tick = async (p) => { await p.clock.runFor(21_000); await p.waitForTimeout(150) }
  const ok = async (p) => { await p.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await p.locator('dialog').waitFor({ state: 'detached' }) }
  const month = (p) => p.locator('.tabs button', { hasText: 'Mon mois' }).click()
  const ops = async (p) => { await p.locator('.tabs button', { hasText: 'Menu' }).click(); await p.locator('dialog button', { hasText: 'Opérations' }).click(); return flat(await p.locator('main').innerText()) }
  const eye = async (p) => { const x = p.locator('header').getByRole('button', { name: 'Afficher les montants masqués' }); if (await x.count()) await x.click() }
  const menu = async (p, n) => { const t = p.locator('.tabs button', { hasText: n }); if (await t.count()) return t.click(); await p.locator('.tabs button', { hasText: 'Menu' }).click(); await p.locator('dialog button', { hasText: n }).first().click() }
  const text = async (p, n) => { await menu(p, n); await p.waitForTimeout(150); return flat(await p.locator('main').innerText()) }
  const box = (p) => p.locator('dialog')
  const old = await open('ancienne/'); let now
  await test('Foyer créé sur l’ancienne version, avec un poste scolaire à un autre montant et un salaire', async () => {
    await old.getByLabel('Identifiant').fill('Foyer'); await old.getByLabel('Code privé').fill(CODE); await old.getByLabel('Mot de passe', { exact: true }).fill(PASS); await old.getByLabel('Confirmer').fill(PASS); await old.getByRole('button', { name: 'Activer le foyer' }).click(); await old.locator('.top').waitFor()
    await menu(old, 'Comptes'); for (const [n, t] of [['Courant', 'banque'], ['Reserve', 'epargne']]) { await old.getByRole('button', { name: 'Compte', exact: true }).click(); await box(old).getByLabel('Nom du compte').fill(n); await box(old).getByLabel('Type').selectOption(t); await box(old).getByLabel('Solde d’ouverture').fill('0'); await ok(old) }
    await menu(old, 'Catégories'); await old.getByRole('button', { name: '+ Catégorie' }).click(); await box(old).getByLabel('Nom').first().fill('École du petit'); await ok(old)
    await menu(old, 'Budget'); await old.getByRole('button', { name: 'Préparer' }).click(); const id = await box(old).locator('select option', { hasText: 'École du petit' }).first().getAttribute('value'); await box(old).getByLabel('Ajouter un poste').selectOption(id); await box(old).getByLabel('École du petit').first().fill('47000'); await old.getByRole('button', { name: 'Accepter ce budget' }).click(); await box(old).waitFor({ state: 'detached' })
    await old.locator('.tabs .plus').click(); await old.getByRole('button', { name: 'Revenu' }).click(); await box(old).locator('[name=amount]').fill('450000'); await ok(old)
  })
  await test('Le téléphone à jour corrige l’école et verse le salaire', async () => {
    now = await open(); await login(now, PASS, 'A jour'); await now.locator('.top').waitFor(); await now.waitForTimeout(400); assert((await text(now, 'Budget')).includes('/ 55 000 FCFA'), await text(now, 'Budget'))
    await menu(now, 'Épargne'); await now.getByRole('button', { name: 'Alimenter mon épargne' }).click(); await box(now).getByRole('button', { name: 'Continuer' }).click(); await box(now).getByRole('button', { name: 'Confirmer le versement' }).click(); await box(now).waitFor({ state: 'detached' })
  })
  await test('13. L’ancien téléphone reçoit la correction, écrit à son tour, et rien ne revient en arrière', async () => {
    await tick(old); await tick(old); assert((await text(old, 'Budget')).includes('/ 55 000 FCFA'), await text(old, 'Budget'))
    await spend(old, '700', 'DepuisAncien'); await ok(old); await tick(old); await tick(now); assert((await ops(now)).includes('DepuisAncien')); assert((await text(now, 'Budget')).includes('/ 55 000 FCFA'))
    await now.reload(); await login(now, PASS); await now.locator('.top').waitFor(); await now.waitForTimeout(300); assert((await text(now, 'Budget')).includes('/ 55 000 FCFA')); await eye(now); assert((await text(now, 'Comptes')).includes('450 000 FCFA')); await menu(now, 'Épargne'); assert.equal(await now.getByRole('button', { name: /^Annuler le versement/ }).count(), 1)
    assert.deepEqual(state.seen.filter((t) => JSON.parse(t).action === 'save').length > 0, true)
  })
  await test('Un montant changé ensuite à la main survit aux écritures de l’ancien téléphone', async () => {
    const set = async (p, v) => { await menu(p, 'Mon mois'); await p.getByRole('button', { name: 'Montant prévu : École du petit' }).click(); await p.getByLabel('Montant prévu en FCFA : École du petit').fill(v); await p.locator('.savebar.now').getByRole('button', { name: 'Enregistrer' }).click(); await p.waitForTimeout(400) }
    await set(now, '62000'); await tick(old); await tick(old); await spend(old, '800', 'Encore'); await ok(old); await tick(now); assert((await text(now, 'Budget')).includes('/ 62 000 FCFA')); await now.reload(); await login(now, PASS); await now.locator('.top').waitFor(); await now.waitForTimeout(300); assert((await text(now, 'Budget')).includes('/ 62 000 FCFA'), 'le choix de l’utilisateur doit rester')
  })
  await test('Une dette saisie sur le téléphone à jour survit aux écritures de l’ancien', async () => {
    await menu(now, 'Dettes'); await now.getByRole('button', { name: 'Nouvelle fiche' }).click(); await box(now).getByLabel('À qui').fill('Oncle fictif'); await box(now).getByLabel('Reste à rembourser').fill('90 000'); await box(now).getByRole('button', { name: 'Enregistrer', exact: true }).click(); await box(now).waitFor({ state: 'detached' }); await now.waitForTimeout(400)
    await tick(old); await tick(old); await spend(old, '900', 'Toujours ancien'); await ok(old); await tick(now); assert((await ops(now)).includes('Toujours ancien')); await now.reload(); await login(now, PASS); await now.locator('.top').waitFor(); await now.waitForTimeout(300); await eye(now); assert((await text(now, 'Dettes')).includes('Reste 90 000 FCFA'))
  })
  await test('Aucune erreur JavaScript', async () => assert.deepEqual(errors, []))
  for (const r of results) console.log(r.join(' | ')); console.log(results.filter((r) => r[0] === 'RÉUSSI').length + '/' + results.length + ' réussis'); await browser.close(); server.close()
})()
