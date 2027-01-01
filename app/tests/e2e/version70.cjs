/**
 * Mise à jour 6.0 vers 7.0 : reprise des données, budget abîmé, dettes et tontines, relevé, agenda, menu. Données fictives.
 * ANCIEN=dossier de la version précédente (racine publiée), ROOT=dossier construit. Les deux sont servis sous /familledouk/.
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert')
const next = process.env.ROOT ?? path.join(__dirname, '../../dist'), shots = process.env.SHOTS, PASS = 'quatre mots fictifs ici'
let root = process.env.ANCIEN
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' }
const results = [], problems = [], flat = (s) => s.replace(/[\s\u00a0\u202f]+/g, ' ')
const test = async (n, f) => { try { await f(); results.push(['RÉUSSI', n]) } catch (e) { results.push(['ÉCHOUÉ', n, String(e.message).split('\n').slice(0, 5).join(' ')]) } }
;(async () => {
  const server = http.createServer((q, r) => {
    if (q.url === '/api/sync') { r.setHeader('content-type', 'application/json'); return r.end('{"first":true}') }
    const u = q.url.split('?')[0]; if (!u.startsWith('/familledouk/')) { r.statusCode = 404; return r.end() }
    const f = path.join(root, u === '/familledouk/' ? 'index.html' : path.basename(u)); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() }
    r.setHeader('content-type', TYPES[path.extname(f)] ?? 'application/octet-stream'); r.end(fs.readFileSync(f))
  }).listen(0)
  const url = `http://localhost:${server.address().port}/familledouk/`, browser = await chromium.launch()
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true }); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') })
  const p = await c.newPage(); p.setDefaultTimeout(5000); p.on('pageerror', (e) => problems.push(e.message)); p.on('request', (q) => q.url().startsWith('http') && !q.url().startsWith(url) && !q.url().endsWith('/api/sync') && problems.push('hors du chemin : ' + q.url()))
  const dlg = () => p.locator('dialog[open]'), gone = () => dlg().waitFor({ state: 'detached' }), body = async () => flat(await p.locator('body').innerText()), main = async () => flat(await p.locator('main').innerText())
  const device = async () => { const b = p.getByRole('button', { name: /^(Budget de cet appareil|Ouvrir le budget gardé sur cet appareil)$/ }), f = p.getByLabel('Phrase secrète'); await b.or(f).first().waitFor(); if (await b.isVisible()) await b.click() }
  const unlock = async () => { await device(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByRole('button', { name: 'Déverrouiller' }).click(); await p.locator('.top').waitFor() }
  const eye = async () => { const b = p.locator('header').getByRole('button', { name: 'Afficher les montants masqués' }); if (await b.count()) await b.click() }
  const tab = async (n) => { const t = p.locator('.tabs button', { hasText: n }); if (await t.count()) return t.click(); await p.locator('.tabs button', { hasText: 'Menu' }).click(); await dlg().locator('button', { hasText: n }).first().click(); await gone() }
  const fill = async (l, v) => { const f = dlg().getByLabel(l, { exact: false }).first(); (await f.evaluate((e) => e.tagName)) === 'SELECT' ? await f.selectOption(v) : await f.fill(v) }
  const send = async (n) => { await dlg().getByRole('button', { name: n, exact: true }).click(); await gone() }
  const add = async (n) => { await p.locator('.add:visible').click(); await dlg().getByRole('button', { name: n }).click() }
  const solde = async (n) => { await tab('Comptes'); return flat(await p.locator('.line', { hasText: n }).first().locator('strong').innerText()) }
  const shot = async (n) => { if (shots) { await p.waitForTimeout(350); await p.screenshot({ path: `${shots}/${n}.png` }) } }

  /** Réécrit le coffre avec une fiche illisible, comme le ferait une version défectueuse. */
  const spoil = () => p.evaluate(async (pass) => {
    const db = await new Promise((ok) => { const r = indexedDB.open('family-finance-os', 1); r.onsuccess = () => ok(r.result) }), done = (r) => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error) })
    const v = await done(db.transaction('vault').objectStore('vault').get('main')), from = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), to = (b) => btoa(Array.from(new Uint8Array(b), (c) => String.fromCharCode(c)).join(''))
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: from(v.salt), iterations: 600000 }, await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const doc = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: from(v.iv) }, key, from(v.cipher)))); doc.entries[0].amount = 'illisible'
    const iv = crypto.getRandomValues(new Uint8Array(12)); await done(db.transaction('vault', 'readwrite').objectStore('vault').put({ ...v, iv: to(iv), cipher: to(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(doc)))) }, 'main')); db.close()
  }, PASS)
  const enterBad = async () => { await p.reload(); await device(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByRole('button', { name: 'Déverrouiller' }).click() }
  const answer = async (n) => { const q = p.locator('dialog.ask'); await q.waitFor(); await q.getByRole('button', { name: n, exact: true }).click(); await q.waitFor({ state: 'detached' }) }

  await test('Préparation en 6.0 : comptes, revenu, dépense, budget', async () => {
    await p.goto(url); await device(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor()
    await tab('Comptes'); for (const [n, t, o] of [['Courant', 'banque', '500 000'], ['Réserve', 'epargne', '100 000']]) { await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', n); await fill('Type', t); await fill('Solde d’ouverture', o); await fill('Date', '2026-10-01'); await send('Enregistrer') }
    await add('Dépense payée'); await fill('Montant', '10 000'); await fill('Catégorie', 'cat-marche'); await fill('Date', '2026-12-24'); await send('Enregistrer')
    await tab('Budget'); await p.getByRole('button', { name: 'Préparer' }).click(); await fill('Ajouter un poste', 'cat-eau'); await fill('Eau', '9000'); await send('Accepter ce budget'); await eye(); assert.equal(await solde('Courant'), '490 000 FCFA')
  })
  const before = {}
  await test('Constat en 6.0 : une seule fiche abîmée ferme tout le budget, sans copie ni export proposés', async () => {
    await c.clock.setFixedTime(new Date('2026-12-26T10:00:00Z')); await p.reload(); await unlock(); await add('Dépense payée'); await fill('Montant', '1 000'); await fill('Catégorie', 'cat-marche'); await send('Enregistrer'); await eye(); before.solde = await solde('Courant')
    await spoil(); await enterBad(); await p.locator('[role=alert], .error').first().waitFor(); const t = await body(); assert(/incohérent|illisible/i.test(t), t.slice(0, 300)); assert(!/copie du|Exporter/.test(t), t.slice(0, 400)); await shot('v70-avant-abime')
  })
  await test('La 7.0 arrive par le cache et propose la copie saine et l’export', async () => {
    root = next; let seen = ''; for (let i = 0; i < 5 && !/version [78]/.test(seen); i++) { await p.reload(); await p.waitForTimeout(700); seen = await body() } assert(/version [78]/.test(seen), seen.slice(0, 200))
    await enterBad(); await p.getByText('Votre budget est toujours là').waitFor(); await shot('v70-abime')
    const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exporter mes données' }).click()]); assert(d.suggestedFilename().endsWith('.ffos')); assert(JSON.parse(fs.readFileSync(await d.path(), 'utf8')).cipher)
  })
  await test('Ouvrir la copie : le budget de la veille revient, la version abîmée reste parmi les copies', async () => {
    await p.getByRole('button', { name: /^Ouvrir la copie du/ }).click(); await answer('Repartir de cette copie'); await p.locator('.top').waitFor(); await eye(); assert.equal(await solde('Courant'), '490 000 FCFA'); await tab('Budget'); assert((await main()).includes('/ 20 000 FCFA'))
    const n = await p.evaluate(() => new Promise((ok) => { const r = indexedDB.open('family-finance-os', 1); r.onsuccess = () => { const q = r.result.transaction('snapshots').objectStore('snapshots').getAll(); q.onsuccess = () => { r.result.close(); ok(q.result.map((x) => x.reason)) } } })); assert(n.includes('Version illisible'), JSON.stringify(n))
    await p.reload(); await unlock(); await eye(); assert.equal(await solde('Courant'), '490 000 FCFA')
  })
  await test('Dette : créée, remboursée avec intérêts, solde et reste justes, un seul mouvement malgré le double appui', async () => {
    await tab('Dettes'); await p.getByRole('button', { name: 'Nouvelle fiche' }).click(); await fill('À qui', 'Oncle fictif'); await fill('Reste à rembourser', '100 000'); await fill('Montant par échéance', '25 000'); await fill('Prochaine échéance', '2026-12-28'); await send('Enregistrer')
    assert((await main()).includes('Reste 100 000 FCFA sur 100 000 FCFA')); await p.getByRole('button', { name: 'Rembourser' }).click(); await fill('Intérêts', '2 000'); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).dblclick(); await gone()
    const t = await main(); assert(t.includes('Reste 75 000 FCFA sur 100 000 FCFA'), t); assert(t.includes('28/01/2027')); assert(t.includes('Patrimoine net 488 000 FCFA'), t); await shot('v70-dettes'); assert.equal(await solde('Courant'), '463 000 FCFA')
    await tab('Vue détaillée'); assert((await main()).includes('Dépenses payées 12 000 FCFA'), (await main()).slice(0, 500))
  })
  await test('Remboursement trop grand refusé ; annulation : tout revient', async () => {
    await tab('Dettes'); await p.getByRole('button', { name: 'Rembourser' }).click(); await fill('Capital', '75 001'); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg().getByText('dépasse ce qui reste dû').waitFor(); await dlg().getByRole('button', { name: 'Fermer' }).click(); await answer('Fermer'); await gone()
    await p.getByRole('button', { name: /^Mouvements/ }).click(); await p.getByRole('button', { name: /^Annuler le mouvement/ }).click(); await answer('Annuler le mouvement'); await p.waitForTimeout(200); assert((await main()).includes('Reste 100 000 FCFA')); assert.equal(await solde('Courant'), '490 000 FCFA')
  })
  await test('Tontine : cotiser puis recevoir le pot, sans dépense ni revenu', async () => {
    await tab('Dettes'); await p.getByRole('button', { name: 'Nouvelle fiche' }).click(); await dlg().locator('label', { hasText: /^Tontine$/ }).click(); await fill('Nom de la tontine', 'Tontine fictive'); await fill('Nombre de tours', '4'); await fill('Notre tour', '1'); await fill('Cotisation', '20 000'); await fill('Prochaine échéance', '2026-12-26'); await send('Enregistrer')
    assert((await main()).includes('Notre tour le 26/12/2026 · 80 000 FCFA')); await p.getByRole('button', { name: 'Cotiser' }).click(); await send('Enregistrer'); await p.getByRole('button', { name: 'Recevoir le pot' }).click(); await send('Enregistrer')
    assert((await main()).includes('Reste à cotiser après le pot 60 000 FCFA')); assert.equal(await solde('Courant'), '550 000 FCFA'); await tab('Vue détaillée'); const t = await main(); assert(t.includes('Dépenses payées 10 000 FCFA') && t.includes('Revenus encaissés 0 FCFA'), t.slice(0, 600))
  })
  const releve = { name: 'releve.csv', mimeType: 'text/csv', buffer: Buffer.from('Date;Libell\u00e9;D\u00e9bit;Cr\u00e9dit\r\n24/12/2026;MARCHE;10 000;\r\n23/12/2026;PHARMACIE DU PLATEAU;7 500;\r\n22/12/2026;REMISE;;3 000\r\n21/12/2026;ALIM EPARGNE;50 000;\r\n', 'latin1') }
  const importer = async () => { await tab('Opérations'); await p.getByRole('button', { name: 'Importer un relevé' }).click(); await dlg().locator('input[type=file]').setInputFiles(releve) }
  await test('Relevé : doublon reconnu, virement choisi, soldes justes', async () => {
    await importer(); await dlg().getByText('3 nouvelles, 1 écartée').waitFor(); await dlg().getByLabel('Poste : ALIM EPARGNE').selectOption({ label: 'Réserve' }); await dlg().getByLabel('Poste : PHARMACIE DU PLATEAU').selectOption('cat-pharmacie'); await p.waitForTimeout(350); await shot('v70-releve'); await send('Enregistrer 3 lignes'); assert.equal(await solde('Courant'), '495 500 FCFA'); assert.equal(await solde('Réserve'), '150 000 FCFA')
  })
  await test('Même relevé relu : rien à ajouter', async () => { await importer(); await dlg().getByText('Aucune nouvelle ligne, 4 écartées').waitFor(); await p.keyboard.press('Escape'); const q = p.locator('dialog.ask'); await p.waitForTimeout(250); if (await q.isVisible()) await q.locator('button').last().click(); await gone(); assert.equal(await solde('Courant'), '495 500 FCFA') })
  await test('Agenda : échéances exportées, sans montant par défaut', async () => {
    await tab('Factures'); assert((await main()).includes('Oncle fictif')); await p.getByRole('button', { name: 'Agenda' }).click(); await p.waitForTimeout(350); await shot('v70-agenda'); const [d] = await Promise.all([p.waitForEvent('download'), dlg().getByRole('button', { name: 'Créer le fichier' }).click()]); const t = fs.readFileSync(await d.path(), 'utf8'); assert(d.suggestedFilename().endsWith('.ics')); assert(t.includes('SUMMARY:À payer : Oncle fictif')); assert(!t.includes('FCFA'))
  })
  await test('Menu rangé par groupes ; graphiques pliés sur téléphone, ouverts d’un appui', async () => {
    await p.locator('.tabs button', { hasText: 'Menu' }).click(); assert.deepEqual(await dlg().locator('.menugroup h3').allInnerTexts(), ['Au quotidien', 'Patrimoine', 'Analyse', 'Configuration']); await p.waitForTimeout(350); await shot('v70-menu'); await p.keyboard.press('Escape'); await gone()
    await tab('Mon mois'); assert.equal(await p.locator('.explorer').count(), 0); await p.locator('.dkjump button', { hasText: 'Graphiques' }).click(); await p.locator('.explorer').waitFor()
  })
  await test('Tout est encore là après fermeture', async () => { await p.reload(); await unlock(); await eye(); assert.equal(await solde('Courant'), '495 500 FCFA'); await tab('Dettes'); const t = await main(); assert(t.includes('Oncle fictif') && t.includes('Tontine fictive')) })
  await test('Montants masqués à l’ouverture sur « Dettes et tontines »', async () => { await p.reload(); await unlock(); await tab('Dettes'); assert(!/\d FCFA/.test(await main()), await main()) })
  await test('320 à 430 px et ordinateur : aucun débordement, thème sombre compris', async () => {
    await eye(); for (const w of [320, 360, 430]) { await p.setViewportSize({ width: w, height: 640 }); for (const t of ['Dettes', 'Factures', 'Accueil', 'Opérations']) { await tab(t); await p.waitForTimeout(60); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), t + w) } }
    await p.setViewportSize({ width: 1280, height: 768 }); await p.waitForTimeout(100); await p.locator('.side button', { hasText: 'Dettes' }).click(); await p.waitForTimeout(100); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await shot('v70-dettes-ordinateur')
  })
  await test('Aucune erreur ni contact extérieur', async () => assert.deepEqual(problems, []))
  for (const r of results) console.log(r.join(' | ')); console.log(results.filter((r) => r[0] === 'RÉUSSI').length + '/' + results.length + ' réussis'); await browser.close(); server.close()
})()
