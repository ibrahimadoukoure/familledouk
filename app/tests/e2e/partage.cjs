/**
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
  const ops = async (p) => { await p.locator('.tabs button', { hasText: 'Menu' }).click(); await p.locator('dialog button', { hasText: 'Opérations' }).click(); return flat(await p.locator('main').innerText()) }
  let a = await open(), b
  await test('Activation : code erroné refusé, puis foyer créé', async () => {
    await a.getByLabel('Identifiant').fill('Foyer'); await a.getByLabel('Code privé').fill('faux'); await a.getByLabel('Mot de passe', { exact: true }).fill(PASS); await a.getByLabel('Confirmer').fill(PASS); await a.getByRole('button', { name: 'Activer le foyer' }).click(); await a.getByText('code incorrect').waitFor()
    await a.getByLabel('Code privé').fill(CODE); await a.getByRole('button', { name: 'Activer le foyer' }).click(); await a.locator('.top').waitFor(); await a.getByRole('button', { name: /Créer un premier compte/ }).click(); await a.locator('dialog').getByLabel('Nom du compte').fill('BanqueSecrete'); await a.locator('dialog').getByLabel('Solde d’ouverture').fill('100000'); await ok(a)
  })
  await test('Second appareil : mauvais mot de passe refusé, puis même budget', async () => {
    b = await open(); await login(b, 'mauvais mot de passe', 'Tablette'); await b.getByText('mot de passe ou code incorrect').waitFor(); await login(b, PASS, 'Tablette'); await b.locator('.top').waitFor(); await spend(b, '2000', 'Depuis tablette'); await ok(b)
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
    await ops(b); assert(!(await ops(b)).includes('Coupure')); state.down = false; await tick(a); await a.locator('.toast', { hasText: '2 saisies en attente envoyées' }).waitFor(); assert(!(await a.locator('.dknet').innerText()).includes('attente')); await tick(b); await b.getByText('Coupure2').waitFor(); assert.equal(times(await ops(b), 'Coupure'), 2)
  })
  await test('Réponse perdue après un enregistrement réussi : aucune opération en double', async () => {
    state.mute = true; await spend(a, '777', 'Muette'); await ok(a); state.mute = false; await ops(a); await tick(a); assert.equal(times(await ops(a), 'Muette'), 1); await ops(b); await tick(b); assert.equal(times(await ops(b), 'Muette'), 1)
  })
  await test('Ouverte sans Internet : saisie possible, conservée après fermeture, réunie à la connexion', async () => {
    state.down = true; await a.reload(); await a.getByText('Le budget partagé est injoignable').waitFor(); const offline = async () => { await a.getByLabel('Mot de passe', { exact: true }).fill(PASS); await a.getByRole('button', { name: 'Ouvrir hors connexion' }).click(); await a.getByText('Hors connexion.').waitFor() }
    await offline(); assert((await ops(a)).includes('Coupure')); await spend(a, '9', 'Voyage'); await ok(a); await a.getByText('1 saisie en attente').waitFor(); await a.reload(); await offline(); await a.getByText('1 saisie en attente').waitFor(); assert((await ops(a)).includes('Voyage')); await spend(a, '8', 'Voyage2'); await ok(a)
    state.down = false; await a.clock.runFor(61_000); await a.getByText('Internet est revenu').waitFor(); await spend(b, '7', 'Pendant'); await ok(b); await a.reload(); await login(a, PASS); await a.getByText('2 saisies faites hors connexion ont été envoyées').waitFor(); const t = await ops(a); for (const x of ['Voyage2', 'Pendant', 'Muette']) assert.equal(times(t, x), 1, x); assert.equal(times(t, 'Voyage'), 2); await ops(b); await tick(b); await b.getByText('Voyage2').waitFor()
  })
  await test('Appareils : liste, retrait par le principal, appareil retiré verrouillé', async () => {
    await a.locator('.dknet').click(); await a.getByText('Appareils : 2 sur 4').waitFor(); await a.getByRole('button', { name: 'Retirer' }).click(); await answer(a, 'Retirer'); await a.getByText('Appareils : 1 sur 4').waitFor(); await a.getByRole('button', { name: 'Fermer' }).click(); await b.clock.runFor(21_000); await b.getByRole('button', { name: 'Se connecter' }).waitFor()
  })
  await test('Appareil retiré : sa copie ne s’ouvre plus hors connexion ; une panne seule ne bloque pas les autres', async () => {
    state.down = true; await b.reload(); await b.getByText('Le foyer a fermé l’accès').waitFor(); assert.equal(await b.getByRole('button', { name: 'Ouvrir hors connexion' }).count(), 0); assert.equal(await b.getByLabel('Mot de passe', { exact: true }).count(), 0)
    await a.reload(); await a.getByRole('button', { name: 'Ouvrir hors connexion' }).waitFor(); state.down = false; await a.reload(); await login(a, PASS); await a.locator('.top').waitFor(); await b.reload(); await login(b, PASS); await b.locator('.top').waitFor()
    state.down = true; await b.reload(); await b.getByRole('button', { name: 'Ouvrir hors connexion' }).waitFor(); state.down = false; await b.reload(); await b.getByRole('button', { name: 'Se connecter' }).waitFor()
  })
  await test('Déconnecter tous les autres : la saisie non envoyée d’un appareil revient à sa reconnexion', async () => {
    await login(b, PASS); await b.locator('.top').waitFor(); await b.locator('.dknet').click(); await b.getByText('Appareils : 2 sur 4').waitFor(); assert.equal(await b.getByRole('button', { name: 'Déconnecter tous les autres appareils' }).count(), 0); await b.getByRole('button', { name: 'Fermer' }).click()
    const c = await open(); await login(c, PASS, 'Troisieme'); await c.locator('.top').waitFor()
    state.down = true; await spend(b, '71', 'GardeeAvant'); await ok(b); state.down = false
    await a.locator('.dknet').click(); await a.getByText('Appareils : 3 sur 4').waitFor(); await a.getByRole('button', { name: 'Déconnecter tous les autres appareils' }).click(); await answer(a, 'Déconnecter'); await a.getByText('Appareils : 1 sur 4').waitFor(); await a.getByRole('button', { name: 'Fermer' }).click()
    await spend(c, '72', 'GardeePendant'); await c.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await c.getByRole('button', { name: 'Se connecter' }).waitFor()
    await ops(b).catch(() => {}); await tick(b); await b.getByRole('button', { name: 'Se connecter' }).waitFor()
    await login(b, PASS); await b.locator('.top').waitFor(); await login(c, PASS); await c.locator('.top').waitFor(); for (const p of [a, b, c]) { await ops(p); await tick(p); const t = await ops(p); for (const x of ['GardeeAvant', 'GardeePendant']) assert.equal(times(t, x), 1, x) }
    await a.locator('.dknet').click(); await a.locator('.bill', { hasText: 'Troisieme' }).getByRole('button', { name: 'Retirer' }).click(); await answer(a, 'Retirer'); await a.getByText('Appareils : 2 sur 4').waitFor(); await a.getByRole('button', { name: 'Fermer' }).click(); await c.close()
    await b.reload(); await b.getByRole('button', { name: 'Se connecter' }).waitFor()
  })
  await test('Mot de passe changé pendant une coupure ailleurs : saisies récupérées avec l’ancien', async () => {
    await login(b, PASS); await b.locator('.top').waitFor(); await spend(b, '6', 'Ancienne'); state.down = true; await ok(b); await b.locator('.dknet', { hasText: '1 en attente' }).waitFor(); await b.goto('about:blank'); state.down = false
    await a.locator('.dknet').click(); await a.getByRole('button', { name: 'Changer le mot de passe' }).click(); await a.getByLabel('Mot de passe actuel').fill(PASS); await a.getByLabel('Nouveau mot de passe').fill('mot intermediaire'); await a.getByLabel('Confirmer').fill('mot intermediaire'); await a.getByRole('button', { name: 'Changer', exact: true }).click(); await a.locator('dialog').waitFor({ state: 'detached' })
    await b.goto(url); await login(b, 'mot intermediaire'); await b.getByText('attendent l’ancien mot de passe').waitFor(); await b.locator('.dknet').click(); await b.getByLabel('Ancien mot de passe').fill('pas le bon mot'); await b.getByRole('button', { name: 'Récupérer ces saisies' }).click(); await b.getByText('n’ouvre pas').waitFor(); await b.getByLabel('Ancien mot de passe').fill(PASS); await b.getByRole('button', { name: 'Récupérer ces saisies' }).click(); await b.getByRole('button', { name: 'Récupérer ces saisies' }).waitFor({ state: 'detached' }); await b.getByRole('button', { name: 'Fermer' }).click(); assert((await ops(b)).includes('Ancienne')); await ops(a); await tick(a); await a.getByText('Ancienne').waitFor()
  })
  await test('Mot de passe changé : l’ancien est refusé, le budget est intact', async () => {
    await a.locator('.dknet').click(); await a.getByRole('button', { name: 'Changer le mot de passe' }).click(); await a.getByLabel('Mot de passe actuel').fill('mot intermediaire'); await a.getByLabel('Nouveau mot de passe').fill('autre mot fictif'); await a.getByLabel('Confirmer').fill('autre mot fictif'); await a.getByRole('button', { name: 'Changer', exact: true }).click(); await a.locator('dialog').waitFor({ state: 'detached' })
    await a.getByRole('button', { name: 'Verrouiller', exact: true }).click(); await login(a, PASS); await a.getByText('mot de passe ou code incorrect').waitFor(); await login(a, 'autre mot fictif'); await a.locator('.top').waitFor(); assert((await ops(a)).includes('Coupure'))
  })
  /* Le cas signalé par le foyer : un téléphone tient son budget à part, l'autre ne voit rien. */
  await test('Case touchée puis laissée : la mise à jour continue d’arriver', async () => {
    await b.reload(); await login(b, 'autre mot fictif'); await b.locator('.top').waitFor(); await month(a); await a.locator('.dkai input').first().focus(); await spend(b, '61', 'PendantFocus'); await ok(b); await a.clock.runFor(21_000); await a.waitForTimeout(200); await a.locator('.dknet.ok').waitFor(); assert(await a.evaluate(() => document.activeElement.matches('input'))); assert((await ops(a)).includes('PendantFocus'))
  })
  await test('Erreur inconnue du serveur : dite clairement, saisie gardée, puis envoyée', async () => {
    state.broken = true; await spend(b, '62', 'Refusee'); await ok(b); await ops(b); await tick(b); const strip = b.locator('.savebar.stop'); await strip.waitFor(); const t = flat(await strip.innerText()); assert(t.includes('1 saisie pas encore envoyée') && t.includes('507'), t)
    state.broken = false; await strip.getByRole('button', { name: 'Enregistrer pour tous' }).click(); await strip.waitFor({ state: 'detached' }); await ops(a); await tick(a); assert.equal(times(await ops(a), 'Refusee'), 1)
  })
  let w
  await test('Téléphone resté à part : l’écran le dit, « Partager » ajoute ses saisies au foyer sans rien écraser', async () => {
    w = await open(); await w.getByRole('button', { name: 'Budget de cet appareil' }).click(); await w.getByLabel('Phrase secrète').fill(LOCAL); await w.getByLabel('Confirmer').fill(LOCAL); await w.getByRole('button', { name: 'Créer', exact: true }).click(); await w.getByRole('button', { name: /Créer un premier compte/ }).click(); await w.locator('dialog').getByLabel('Nom du compte').fill('Porte-monnaie'); await w.locator('dialog').getByLabel('Solde d’ouverture').fill('20000'); await ok(w)
    await spend(w, '1500', 'Pain de Madame'); await ok(w); await spend(w, '2000', 'Depuis tablette'); await ok(w); assert(flat(await w.locator('.savebar.alone').innerText()).includes('Sur cet appareil seulement')); await month(w); await w.waitForTimeout(4500); if (process.env.SHOTS) await w.screenshot({ path: process.env.SHOTS + '/seul.png' }); const before = await ops(a); assert(!before.includes('Pain de Madame'))
    await w.locator('.savebar.alone').getByRole('button', { name: 'Enregistrer pour tous' }).click(); await w.getByText('vos saisies seront ajoutées au budget du foyer').waitFor(); await login(w, 'autre mot fictif', 'Madame'); const d = w.locator('dialog'); await d.getByText('Rien n’est remplacé ni effacé').waitFor()
    const box = (n) => d.locator('label.check', { hasText: n }).locator('input'); assert(await box('Pain de Madame').isChecked()); assert(!(await box('Depuis tablette').isChecked())); assert(flat(await d.innerText()).includes('Une saisie semblable existe déjà')); if (process.env.SHOTS) await w.screenshot({ path: process.env.SHOTS + '/reunir.png' })
    await d.getByRole('button', { name: 'Ajouter 1 saisie' }).click(); await d.getByText('1 saisie ajoutée').waitFor(); await d.getByRole('button', { name: 'Terminer' }).click()
    await tick(a); const after = await ops(a); assert.equal(times(after, 'Pain de Madame'), 1); assert.equal(times(after, 'Depuis tablette'), 1); for (const x of ['Coupure2', 'Voyage2', 'PendantFocus']) assert.equal(times(after, x), times(before, x), x)
    assert.equal(times(await ops(w), 'Pain de Madame'), 1)
  })
  await test('Son budget d’origine reste sur son téléphone ; il n’est proposé à nouveau que s’il change', async () => {
    await w.reload(); await login(w, 'autre mot fictif'); await w.locator('.top').waitFor(); await w.waitForTimeout(300); assert.equal(await w.locator('.demo.alone,.savebar').count(), 0)
    await w.getByRole('button', { name: 'Verrouiller', exact: true }).click(); await w.getByRole('button', { name: 'Budget de cet appareil' }).click(); await w.getByLabel('Phrase secrète').fill(LOCAL); await w.getByRole('button', { name: 'Déverrouiller' }).click(); await w.locator('.top').waitFor(); assert((await ops(w)).includes('Pain de Madame')); await spend(w, '700', 'Apres coup'); await ok(w)
    await w.getByRole('button', { name: 'Verrouiller', exact: true }).click(); const back = w.getByRole('button', { name: 'Budget partagé du foyer' }); await w.locator('form').first().waitFor(); if (await back.isVisible()) await back.click(); await login(w, 'autre mot fictif'); await w.locator('.demo.alone', { hasText: 'hors du partage' }).getByRole('button', { name: 'Réunir' }).click(); await w.locator('dialog').getByLabel('Phrase secrète').fill(LOCAL); await w.locator('dialog').getByRole('button', { name: 'Ouvrir', exact: true }).click()
    await w.getByRole('button', { name: 'Ajouter 1 saisie' }).click(); await w.getByText('1 saisie ajoutée').waitFor(); await w.getByRole('button', { name: 'Terminer' }).click(); await ops(a); await tick(a); assert.equal(times(await ops(a), 'Apres coup'), 1); assert.equal(times(await ops(a), 'Pain de Madame'), 1)
  })
  await test('Sauvegarde du téléphone de Madame ajoutée depuis celui de Monsieur, sans doublon', async () => {
    const side = await open(); await side.getByRole('button', { name: 'Budget de cet appareil' }).click(); await side.getByLabel('Phrase secrète').fill(LOCAL); await side.getByLabel('Confirmer').fill(LOCAL); await side.getByRole('button', { name: 'Créer', exact: true }).click(); await side.getByRole('button', { name: /Créer un premier compte/ }).click(); await side.locator('dialog').getByLabel('Nom du compte').fill('BanqueSecrete'); await side.locator('dialog').getByLabel('Solde d’ouverture').fill('1'); await ok(side); await spend(side, '830', 'Du fichier'); await ok(side)
    const settings = async (p) => { await p.locator('.tabs button', { hasText: 'Menu' }).click(); await p.locator('dialog button', { hasText: 'Réglages' }).click() }; await settings(side); await side.getByRole('button', { name: 'Exporter' }).click(); await side.locator('dialog').getByLabel('Phrase secrète du fichier').fill(LOCAL); await side.locator('dialog').getByLabel('Confirmer').fill(LOCAL); const file = side.waitForEvent('download'); await side.getByRole('button', { name: 'Créer le fichier' }).click(); const saved = await (await file).path()
    for (const text of ['1 saisie ajoutée', 'Tout est déjà dans le budget ouvert']) { await settings(a); await a.getByRole('button', { name: 'Réunir', exact: true }).click(); const d = a.locator('dialog'); await d.getByLabel('Fichier de sauvegarde').setInputFiles({ name: 'x.ffos', mimeType: 'application/octet-stream', buffer: fs.readFileSync(saved) }); await d.getByLabel('Phrase secrète du fichier').fill(LOCAL); await d.getByRole('button', { name: 'Ouvrir' }).click(); if (text.startsWith('1')) await d.getByRole('button', { name: 'Ajouter 1 saisie' }).click(); await d.getByText(text).waitFor(); await d.getByRole('button', { name: 'Terminer' }).click() }
    await ops(b); await tick(b); assert.equal(times(await ops(b), 'Du fichier'), 1)
  })
  await test('Nouvelle version : proposée sans interrompre un budget ouvert, installée seule sur l’écran d’entrée, une fois', async () => {
    let loads = 0; b.on('load', () => loads++); state.version = '99.0.0'; await ops(b); await b.clock.runFor(31_000); await b.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); const strip = b.locator('.demo', { hasText: 'Nouvelle version' }); await strip.waitFor(); await spend(b, '64', 'AvantMaj'); await ok(b); assert.equal(loads, 0)
    await strip.getByRole('button', { name: 'Mettre à jour' }).click(); await b.getByRole('button', { name: 'Se connecter' }).waitFor(); assert.equal(loads, 1); await login(b, 'autre mot fictif'); await b.locator('.top').waitFor(); assert.equal(times(await ops(b), 'AvantMaj'), 1)
    const c = await open(); let n = 0; c.on('load', () => n++); await c.waitForTimeout(600); await c.getByRole('button', { name: 'Se connecter' }).waitFor(); assert(n <= 1); assert.equal(await c.evaluate(() => sessionStorage.getItem('dk-maj')), '99.0.0'); await c.getByLabel('Mot de passe', { exact: true }).fill('en cours'); await c.waitForTimeout(400); assert.equal(await c.getByLabel('Mot de passe', { exact: true }).inputValue(), 'en cours')
    state.version = '1.0.0'; const d = await open(); await d.waitForTimeout(300); assert.equal(await d.getByRole('button', { name: 'Installer la nouvelle version' }).count(), 0); state.version = null
  })
  await test('Quatre appareils déjà connectés : on entre depuis l’écran même, les autres sont déconnectés, le budget est intact', async () => {
    while (state.devices.length < 4) state.devices.push({ id: 'vieux-' + state.devices.length, main: false, label: 'Ancien' })
    const before = await ops(a), c = await open(); await login(c, 'autre mot fictif', 'Mac'); await c.getByText('Quatre appareils sont déjà connectés').waitFor(); if (process.env.SHOTS) await c.screenshot({ path: process.env.SHOTS + '/plein.png' })
    await c.getByRole('button', { name: 'Déconnecter les autres et entrer ici' }).click(); assert.equal(await c.getByLabel('Mot de passe', { exact: true }).inputValue(), 'autre mot fictif'); await c.getByLabel('Code privé').fill(CODE); if (process.env.SHOTS) await c.screenshot({ path: process.env.SHOTS + '/plein2.png' })
    await c.getByRole('button', { name: 'Déconnecter les autres et entrer' }).click(); await answer(c, 'Déconnecter'); await c.locator('.top').waitFor(); const after = await ops(c); for (const x of ['Pain de Madame', 'Coupure2', 'Refusee']) assert.equal(times(after, x), times(before, x), x)
    await tick(a); await a.getByRole('button', { name: 'Se connecter' }).waitFor(); await login(a, 'autre mot fictif'); await a.locator('.top').waitFor(); await spend(c, '65', 'DepuisMac'); await ok(c); await c.locator('.toast', { hasText: 'Enregistré pour tout le foyer' }).waitFor(); await ops(a); await tick(a); await a.getByText('DepuisMac').waitFor()
  })
  await test('Le serveur ne reçoit ni donnée, ni mot de passe, ni code en clair', async () => { const all = state.seen.join('\n'); assert(state.seen.length > 20); for (const w of ['BanqueSecrete', 'tablette"', 'Coupure', 'Voyage', 'Pain de Madame', LOCAL, PASS, CODE, 'autre mot', 'foyer']) assert(!all.includes(w), w) })
  await test('Aucun contact extérieur, aucune erreur JavaScript', async () => { assert.deepEqual(outside, []); assert.deepEqual(errors, []) })
  await browser.close(); server.close()
  for (const r of results) console.log(r.join(' | '))
  const ko = results.filter((r) => r[0] === 'ÉCHOUÉ').length
  console.log(`${results.length - ko}/${results.length} réussis`); process.exit(ko ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
