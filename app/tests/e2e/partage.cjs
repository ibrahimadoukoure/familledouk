/**
 * Budget partagé, avec un serveur FICTIF qui imite les réponses attendues par l'application.
 * Il ne prouve rien sur le vrai serveur : seul le côté application est vérifié.
 * Construire d'abord : VITE_SYNC_URL=https://exemple.invalid npx vite build --outDir /tmp/partage ; puis ROOT=/tmp/partage node tests/e2e/partage.cjs
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert'), crypto = require('crypto')
const root = process.env.ROOT, PASS = 'mot de passe fictif', CODE = 'code-fictif', sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const state = { home: null, devices: [], down: false, mute: false, seen: [] }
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
  if (!d) return [401, { error: 'session' }]
  if (b.action === 'read') return [200, { rev: h.rev, ...(h.rev > b.rev ? { blob: h.blob } : {}), devices: state.devices.map((x) => ({ id: x.id, label: x.label, main: x.main, me: x === d })) }]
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
    const f = path.join(root, q.url === '/' ? 'index.html' : path.basename(q.url)); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() } r.setHeader('content-type', f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'); r.end(fs.readFileSync(f))
  }).listen(0)
  const url = `http://localhost:${server.address().port}/`, browser = await chromium.launch(), errors = [], outside = []
  const open = async () => { const c = await browser.newContext({ viewport: { width: 390, height: 844 } }); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') }); const p = await c.newPage(); p.setDefaultTimeout(5000); p.on('dialog', (d) => { errors.push('boîte du navigateur : ' + d.message()); void d.accept() }); p.on('pageerror', (e) => errors.push(e.message)); p.on('request', (q) => q.url().startsWith('http') && !q.url().startsWith(url) && outside.push(q.url())); await p.goto(url); return p }
  const login = async (p, pass, label, user = 'Foyer') => { await p.getByLabel('Identifiant').fill(user); await p.getByLabel('Mot de passe', { exact: true }).fill(pass); if (label) await p.getByLabel('Nom de cet appareil').fill(label); await p.getByRole('button', { name: 'Se connecter' }).click() }
  const flat = (s) => s.replace(/[\s\u00a0\u202f]+/g, ' ')
  const spend = async (p, n, t) => { await p.locator('.tabs .plus').click(); await p.getByRole('button', { name: 'Dépense payée' }).click(); await p.locator('dialog [name=amount]').fill(n); await p.locator('dialog [name=categoryId]').selectOption('cat-divers'); await p.locator('dialog [name=title]').fill(t) }
  const answer = async (p, name) => { const q = p.locator('dialog.ask'); await q.getByRole('button', { name, exact: true }).click(); await q.waitFor({ state: 'detached' }) }
  const times = (t, w) => t.split(w).length - 1
  const tick = async (p) => { await p.clock.runFor(21_000); await p.waitForTimeout(150) }
  const ok = async (p) => { await p.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await p.locator('dialog').waitFor({ state: 'detached' }) }
  const month = (p) => p.locator('.tabs button', { hasText: 'Mon mois' }).click()
  const ops = async (p) => { await p.locator('.tabs button', { hasText: 'Opérations' }).click(); return flat(await p.locator('main').innerText()) }
  let a = await open(), b
  await test('Activation : code erroné refusé, puis foyer créé', async () => {
    await a.getByLabel('Identifiant').fill('Foyer'); await a.getByLabel('Code privé').fill('faux'); await a.getByLabel('Mot de passe', { exact: true }).fill(PASS); await a.getByLabel('Confirmer').fill(PASS); await a.getByRole('button', { name: 'Activer le foyer' }).click(); await a.getByText('code incorrect').waitFor()
    await a.getByLabel('Code privé').fill(CODE); await a.getByRole('button', { name: 'Activer le foyer' }).click(); await a.locator('.top').waitFor(); await a.getByRole('button', { name: /Créer un premier compte/ }).click(); await a.locator('dialog').getByLabel('Nom du compte').fill('BanqueSecrete'); await a.locator('dialog').getByLabel('Solde d’ouverture').fill('100000'); await ok(a)
  })
  await test('Second appareil : mauvais mot de passe refusé, puis même budget', async () => {
    b = await open(); await login(b, 'mauvais mot de passe', 'Tablette'); await b.getByText('mot de passe ou code incorrect').waitFor(); await login(b, PASS, 'Tablette'); await b.locator('.dk').waitFor(); await spend(b, '2000', 'Depuis tablette'); await ok(b)
  })
  await test('Mise à jour reçue par le premier appareil sans recharger', async () => { await ops(a); await a.clock.runFor(21_000); await a.getByText('Depuis tablette').waitFor() })
  await test('Saisies simultanées : réunies sans refaire la saisie, rien n’est perdu', async () => {
    await spend(a, '300', 'Telephone'); await spend(b, '400', 'Tablette2'); await ok(b); await ok(a); const t = await ops(a); for (const x of ['Depuis tablette', 'Telephone', 'Tablette2']) assert.equal(times(t, x), 1, x)
    await ops(b); await tick(b); await b.getByText('Telephone').waitFor()
  })
  await test('Même fiche, deux montants : aucune horloge ne tranche, le choix fait sur un appareil passe à l’autre', async () => {
    const edit = async (p, n) => { await ops(p); await p.locator('.line', { hasText: 'Telephone' }).click(); await p.locator('dialog [name=amount]').fill(n) }
    await edit(a, '310'); await edit(b, '320'); await ok(b); await a.clock.runFor(1500); await ok(a); await a.getByText('a reçu deux versions différentes').waitFor(); await a.getByRole('button', { name: 'Compris' }).click()
    await month(a); const box = a.locator('.dispute'); for (const n of ['Montant 310 FCFA', 'Montant 320 FCFA', 'Payé 310 FCFA', 'BanqueSecrete']) assert(flat(await box.innerText()).includes(n), n); await ops(b); await tick(b); await month(b); await b.locator('.dispute').waitFor()
    const keep = box.locator('.versions > div', { hasText: 'Montant 310' }).getByRole('button'), label = (await keep.innerText()).split(':')[0].trim(); assert(label.startsWith('Garder')); await keep.click(); await answer(a, 'Confirmer'); await box.waitFor({ state: 'detached' }); assert((await ops(a)).includes('310 FCFA')); await ops(b); await tick(b); await b.getByText('310 FCFA').waitFor(); await month(b); assert.equal(await b.locator('.dispute').count(), 0)
  })
  const pay = async (p, n) => { await p.locator('.tabs button', { hasText: 'Menu' }).click(); await p.locator('dialog button', { hasText: 'Factures' }).click(); await p.locator('.bill', { hasText: 'École' }).getByRole('button', { name: 'Payer' }).click(); await p.locator('dialog').getByLabel('Montant').first().fill(n) }, save = async (p) => { await p.locator('dialog .foot .cta').click(); await p.locator('dialog').waitFor({ state: 'detached' }) }
  await test('Deux versements sur la même facture : les deux restent, le reste dû est juste partout', async () => {
    await a.locator('.tabs .plus').click(); await a.getByRole('button', { name: 'Facture à payer' }).click(); await a.locator('dialog [name=amount]').fill('10000'); await a.locator('dialog [name=categoryId]').selectOption('cat-divers'); await a.locator('dialog [name=title]').fill('École'); await ok(a); await ops(b); await tick(b); await b.getByText('École').waitFor()
    await pay(a, '3000'); await pay(b, '4000'); await save(b); await save(a); await a.getByText('sont tous gardés').waitFor(); await a.getByRole('button', { name: 'Compris' }).click(); for (const p of [a, b]) { await ops(p); await tick(p); await p.locator('.tabs button', { hasText: 'Menu' }).click(); await p.locator('dialog button', { hasText: 'Factures' }).click(); assert(flat(await p.locator('.bill', { hasText: 'École' }).innerText()).includes('payé 7 000 FCFA sur 10 000 FCFA')) }
  })
  await test('Suppression contre paiement : la fiche reste ouverte, sa suppression demande une décision', async () => {
    await pay(b, '1000'); await ops(a); await a.locator('.line', { hasText: 'École' }).click(); await a.locator('dialog').getByRole('button', { name: 'Supprimer' }).click(); const q = a.locator('dialog.ask'); await a.waitForTimeout(200); if (await q.isVisible()) await q.locator('button').last().click(); await a.locator('dialog').first().waitFor({ state: 'detached' }); await save(b)
    await month(b); await b.locator('.dispute', { hasText: 'Fiche supprimée' }).waitFor(); await b.getByRole('button', { name: /Garder la première version/ }).click(); await answer(b, 'Confirmer'); await b.locator('.dispute').waitFor({ state: 'detached' }); await ops(a); await tick(a); assert((await ops(a)).includes('École')); const x = b.getByRole('button', { name: 'Compris' }); if (await x.isVisible()) await x.click()
  })
  await test('Coupure : saisies gardées en attente, chiffrées, puis envoyées seules au retour', async () => {
    state.down = true; await spend(a, '500', 'Coupure'); await ok(a); await a.locator('.toast', { hasText: 'Gardé sur cet appareil' }).waitFor(); await spend(a, '501', 'Coupure2'); await ok(a); await a.locator('.dknet', { hasText: '2 en attente' }).waitFor()
    const raw = await a.evaluate(() => new Promise((yes) => { const r = indexedDB.open('douk-partage'); r.onsuccess = () => { const q = r.result.transaction('derniere').objectStore('derniere').getAll(); q.onsuccess = () => yes(JSON.stringify(q.result)) } })); assert(raw.includes('cipher') && !raw.includes('Coupure'))
    await ops(b); assert(!(await ops(b)).includes('Coupure')); state.down = false; await ops(a); await tick(a); await a.locator('.toast', { hasText: '2 saisies en attente envoyées' }).waitFor(); assert(!(await a.locator('.dknet').innerText()).includes('attente')); await tick(b); await b.getByText('Coupure2').waitFor(); assert.equal(times(await ops(b), 'Coupure'), 2)
  })
  await test('Réponse perdue après un enregistrement réussi : aucune opération en double', async () => {
    state.mute = true; await spend(a, '777', 'Muette'); await ok(a); state.mute = false; await ops(a); await tick(a); assert.equal(times(await ops(a), 'Muette'), 1); await ops(b); await tick(b); assert.equal(times(await ops(b), 'Muette'), 1)
  })
  await test('Ouverte sans Internet : saisie possible, conservée après fermeture, réunie à la connexion', async () => {
    state.down = true; await a.reload(); await a.getByText('Le budget partagé est injoignable').waitFor(); const offline = async () => { await a.getByLabel('Mot de passe', { exact: true }).fill(PASS); await a.getByRole('button', { name: 'Ouvrir hors connexion' }).click(); await a.getByText('Hors connexion.').waitFor() }
    await offline(); assert((await ops(a)).includes('Coupure')); await spend(a, '9', 'Voyage'); await ok(a); await a.getByText('1 saisie en attente').waitFor(); await a.reload(); await offline(); await a.getByText('1 saisie en attente').waitFor(); assert((await ops(a)).includes('Voyage')); await spend(a, '8', 'Voyage2'); await ok(a)
    state.down = false; await spend(b, '7', 'Pendant'); await ok(b); await a.reload(); await login(a, PASS); await a.getByText('2 saisies faites hors connexion ont été envoyées').waitFor(); const t = await ops(a); for (const x of ['Voyage2', 'Pendant', 'Muette']) assert.equal(times(t, x), 1, x); assert.equal(times(t, 'Voyage'), 2); await ops(b); await tick(b); await b.getByText('Voyage2').waitFor()
  })
  await test('Appareils : liste, retrait par le principal, appareil retiré verrouillé', async () => {
    await a.locator('.dknet').click(); await a.getByText('Appareils : 2 sur 4').waitFor(); await a.getByRole('button', { name: 'Retirer' }).click(); await answer(a, 'Retirer'); await a.getByText('Appareils : 1 sur 4').waitFor(); await a.getByRole('button', { name: 'Fermer' }).click(); await b.clock.runFor(21_000); await b.getByRole('button', { name: 'Se connecter' }).waitFor()
  })
  await test('Appareil retiré : sa copie ne s’ouvre plus hors connexion ; une panne seule ne bloque pas les autres', async () => {
    state.down = true; await b.reload(); await b.getByText('Le foyer a fermé l’accès').waitFor(); assert.equal(await b.getByRole('button', { name: 'Ouvrir hors connexion' }).count(), 0); assert.equal(await b.getByLabel('Mot de passe', { exact: true }).count(), 0)
    await a.reload(); await a.getByRole('button', { name: 'Ouvrir hors connexion' }).waitFor(); state.down = false; await a.reload(); await login(a, PASS); await a.locator('.dk').waitFor(); await b.reload(); await login(b, PASS); await b.locator('.dk').waitFor()
    state.down = true; await b.reload(); await b.getByRole('button', { name: 'Ouvrir hors connexion' }).waitFor(); state.down = false; await b.reload(); await b.getByRole('button', { name: 'Se connecter' }).waitFor()
  })
  await test('Mot de passe changé pendant une coupure ailleurs : saisies récupérées avec l’ancien', async () => {
    await login(b, PASS); await b.locator('.dk').waitFor(); await spend(b, '6', 'Ancienne'); state.down = true; await ok(b); await b.locator('.dknet', { hasText: '1 en attente' }).waitFor(); await b.goto('about:blank'); state.down = false
    await a.locator('.dknet').click(); await a.getByRole('button', { name: 'Changer le mot de passe' }).click(); await a.getByLabel('Mot de passe actuel').fill(PASS); await a.getByLabel('Nouveau mot de passe').fill('mot intermediaire'); await a.getByLabel('Confirmer').fill('mot intermediaire'); await a.getByRole('button', { name: 'Changer', exact: true }).click(); await a.locator('dialog').waitFor({ state: 'detached' })
    await b.goto(url); await login(b, 'mot intermediaire'); await b.getByText('attendent l’ancien mot de passe').waitFor(); await b.locator('.dknet').click(); await b.getByLabel('Ancien mot de passe').fill('pas le bon mot'); await b.getByRole('button', { name: 'Récupérer ces saisies' }).click(); await b.getByText('n’ouvre pas').waitFor(); await b.getByLabel('Ancien mot de passe').fill(PASS); await b.getByRole('button', { name: 'Récupérer ces saisies' }).click(); await b.getByRole('button', { name: 'Récupérer ces saisies' }).waitFor({ state: 'detached' }); await b.getByRole('button', { name: 'Fermer' }).click(); assert((await ops(b)).includes('Ancienne')); await ops(a); await tick(a); await a.getByText('Ancienne').waitFor()
  })
  await test('Mot de passe changé : l’ancien est refusé, le budget est intact', async () => {
    await a.locator('.dknet').click(); await a.getByRole('button', { name: 'Changer le mot de passe' }).click(); await a.getByLabel('Mot de passe actuel').fill('mot intermediaire'); await a.getByLabel('Nouveau mot de passe').fill('autre mot fictif'); await a.getByLabel('Confirmer').fill('autre mot fictif'); await a.getByRole('button', { name: 'Changer', exact: true }).click(); await a.locator('dialog').waitFor({ state: 'detached' })
    await a.locator('.locknow').click(); await login(a, PASS); await a.getByText('mot de passe ou code incorrect').waitFor(); await login(a, 'autre mot fictif'); await a.locator('.dk').waitFor(); assert((await ops(a)).includes('Coupure'))
  })
  await test('Le serveur ne reçoit ni donnée, ni mot de passe, ni code en clair', async () => { const all = state.seen.join('\n'); assert(state.seen.length > 20); for (const w of ['BanqueSecrete', 'tablette"', 'Coupure', 'Voyage', PASS, CODE, 'autre mot', 'foyer']) assert(!all.includes(w), w) })
  await test('Aucun contact extérieur, aucune erreur JavaScript', async () => { assert.deepEqual(outside, []); assert.deepEqual(errors, []) })
  await browser.close(); server.close()
  for (const r of results) console.log(r.join(' | '))
  const ko = results.filter((r) => r[0] === 'ÉCHOUÉ').length
  console.log(`${results.length - ko}/${results.length} réussis`); process.exit(ko ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
