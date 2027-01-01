/**
 * Mise à jour 5.0 vers 6.0 et espace d'épargne : les 17 contrôles du cahier du 28/12/2026, sur la page livrée. Données fictives.
 * ANCIEN=dossier de la version précédente (racine publiée), ROOT=dossier construit. Les deux sont servis sous /familledouk/.
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert')
const next = process.env.ROOT ?? path.join(__dirname, '../../dist'), shots = process.env.SHOTS, PASS = 'quatre mots fictifs ici', PAY = '450 000', SCHOOL = '55 000 FCFA'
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
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') })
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
  const row = (n) => p.locator('.dkline', { hasText: n }).first()
  const shot = async (n) => { if (shots) { await p.waitForTimeout(350); await p.screenshot({ path: `${shots}/${n}.png` }) } }
  const feed = async () => { await tab('Épargne'); await p.getByRole('button', { name: 'Alimenter mon épargne' }).click() }

  await test('Préparation avec l’ancienne version : comptes, école à un autre montant, salaire reçu', async () => {
    await p.goto(url); await device(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor()
    await tab('Comptes'); for (const [n, t] of [['Courant', 'banque'], ['Réserve', 'epargne']]) { await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', n); await fill('Type', t); await fill('Solde d’ouverture', '0'); await fill('Date', '2026-10-01'); await send('Enregistrer') }
    await tab('Catégories'); await p.getByRole('button', { name: '+ Catégorie' }).click(); await fill('Nom', 'École du petit'); await send('Enregistrer')
    await tab('Budget'); await p.getByRole('button', { name: 'Préparer' }).click(); const id = await dlg().locator('select option', { hasText: 'École du petit' }).first().getAttribute('value'); await fill('Ajouter un poste', id); await fill('École du petit', '47000'); await fill('Ajouter un poste', 'cat-eau'); await fill('Eau', '9000'); await send('Accepter ce budget')
    await add('Revenu'); await fill('Montant', PAY); await send('Enregistrer')
    assert.equal(await solde('Courant'), '450 000 FCFA')
  })
  await test('17. Page installée en 5.0 : la 6.0 arrive par le cache hors connexion', async () => {
    await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await p.waitForTimeout(300); root = next
    let seen = ''; for (let i = 0; i < 4 && !/version [678]/.test(seen); i++) { await p.reload(); await p.waitForTimeout(700); seen = await body() } assert(/version [678]/.test(seen), seen.slice(0, 200))
  })
  await test('1 et 3. École à 55 000 dès l’ouverture, le reste intact', async () => {
    await unlock(); await p.locator('.demo.notes', { hasText: 'École du petit : 55 000 FCFA par mois' }).waitFor()
    await tab('Mon mois'); assert(flat(await row('École du petit').innerText()).includes('Prévu ' + SCHOOL)); await tab('Budget'); assert((await main()).includes('École du petit 0 FCFA / 55 000 FCFA')); assert((await main()).includes('/ 20 000 FCFA'))
    await p.getByRole('button', { name: 'Mois suivant' }).click(); assert((await main()).includes('55 000 FCFA') || (await main()).includes('Préparer')); await p.getByRole('button', { name: 'Mois précédent' }).click()
  })
  await test('2. Toujours juste après fermeture et réouverture, et modifiable à la main', async () => {
    await p.reload(); await unlock(); await p.waitForTimeout(300); assert.equal(await p.locator('.demo.notes', { hasText: '55 000' }).count(), 0); await tab('Budget'); assert((await main()).includes('/ 55 000 FCFA'))
    const set = async (v) => { await tab('Mon mois'); await p.getByRole('button', { name: 'Montant prévu : École du petit' }).click(); await p.getByLabel('Montant prévu en FCFA : École du petit').fill(v); await p.locator('.savebar.now').getByRole('button', { name: 'Enregistrer' }).click(); await p.waitForTimeout(300); await tab('Budget') }
    await set('61000'); assert((await main()).includes('/ 61 000 FCFA')); await p.reload(); await unlock(); await tab('Budget'); assert((await main()).includes('/ 61 000 FCFA')); await set('55000')
  })
  await test('6. Aucun salaire ni épargne à l’écran à l’ouverture', async () => {
    await p.reload(); await unlock()
    for (const t of ['Accueil', 'Mon mois', 'Épargne', 'Salaires', 'Comptes', 'Opérations', 'Vue détaillée', 'Bilan', 'Budget', 'Projets']) { await tab(t); await p.waitForTimeout(80); assert(!(await body()).includes(PAY), t) } await tab('Accueil'); await shot('v60-accueil')
  })
  await test('4 et 5. Mon mois : salaires absents des cases, plus de « Virements nets »', async () => { await eye(); await tab('Mon mois'); const t = await main(); assert(!/Salaire|Monsieur|Madame|Virements nets/.test(t), t); assert(await p.locator('.dkline').count() >= 2) })
  await test('8. Versement partiel, puis 10. annulation : soldes rétablis', async () => {
    await feed(); await dlg().locator('label', { hasText: 'Une partie' }).click(); await fill('Montant à verser', '150 000'); await dlg().getByRole('button', { name: 'Continuer' }).click(); await shot('v60-verifier'); await send('Confirmer le versement')
    assert.equal(await solde('Courant'), '300 000 FCFA'); assert.equal(await solde('Réserve'), '150 000 FCFA')
    await tab('Épargne'); await p.getByRole('button', { name: /^Annuler le versement/ }).click(); const q = p.locator('dialog.ask'); await p.waitForTimeout(200); if (await q.isVisible()) await q.locator('button').last().click(); await p.waitForTimeout(200)
    assert.equal(await solde('Courant'), '450 000 FCFA'); assert.equal(await solde('Réserve'), '0 FCFA')
  })
  await test('Montant au-delà du disponible : refusé, rien ne bouge', async () => {
    await feed(); await dlg().locator('label', { hasText: 'Une partie' }).click(); await fill('Montant à verser', '450 001'); await dlg().getByRole('button', { name: 'Continuer' }).click(); await dlg().locator('[role=alert], .error').first().waitFor(); await p.keyboard.press('Escape'); const q = p.locator('dialog.ask'); await p.waitForTimeout(200); if (await q.isVisible()) await q.locator('button').last().click(); await gone(); assert.equal(await solde('Réserve'), '0 FCFA')
  })
  await test('7 et 9. Tout le salaire, double appui : un seul versement', async () => {
    await feed(); await dlg().getByRole('button', { name: 'Continuer' }).click(); await dlg().getByRole('button', { name: 'Confirmer le versement' }).dblclick(); await gone()
    assert.equal(await solde('Courant'), '0 FCFA'); assert.equal(await solde('Réserve'), '450 000 FCFA'); await p.reload(); await unlock(); await eye(); assert.equal(await solde('Réserve'), '450 000 FCFA'); await tab('Épargne'); assert.equal(await p.getByRole('button', { name: /^Annuler le versement/ }).count(), 1); await shot('v60-epargne')
  })
  await test('11. Dépenses à zéro, revenu compté une fois, aucune perte affichée', async () => {
    await tab('Accueil'); assert((await main()).includes('Dépenses réalisées 0 FCFA')); await tab('Vue détaillée'); const t = await main(); assert(t.includes('Revenus encaissés 450 000 FCFA')); assert(t.includes('Dépenses payées 0 FCFA')); assert(!/Virements nets|[−-] ?450 000/.test(t), t); await tab('Mon mois'); assert(!/Virements nets|[−-] ?450 000/.test(await main()))
  })
  await test('12. Mois suivant : versé 0, total conservé, école toujours juste', async () => {
    await c.clock.setFixedTime(new Date('2027-01-03T10:00:00Z')); await p.reload(); await unlock(); await eye(); await tab('Épargne'); const t = await main(); assert(t.includes('Versé en janvier 0 FCFA'), t.slice(0, 300)); assert(t.includes('Total épargné 450 000 FCFA')); await tab('Mon mois'); assert(flat(await row('École du petit').innerText()).includes('Prévu ' + SCHOOL))
  })
  await test('14. Téléphones de 320, 360 et 430 px et ordinateur : aucun débordement, rien sous la barre', async () => {
    for (const w of [320, 360, 430]) { await p.setViewportSize({ width: w, height: 640 }); for (const t of ['Accueil', 'Mon mois', 'Épargne', 'Salaires', 'Budget', 'Bilan']) { await tab(t); await p.waitForTimeout(60); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), t + w); await p.evaluate(() => scrollTo(0, document.body.scrollHeight)); assert(await p.evaluate(() => { const nav = document.querySelector('.tabs').getBoundingClientRect().top; return document.querySelector('main').lastElementChild.getBoundingClientRect().bottom <= nav + 1 }), 'bas de page caché : ' + t + w) }
      await feed(); await p.waitForTimeout(450); const foot = await dlg().locator('.foot .cta').boundingBox(); assert(foot.y + foot.height <= 641 && foot.x + foot.width <= w, w + JSON.stringify(foot)); await p.keyboard.press('Escape'); await gone() }
    await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(100); for (const t of ['Accueil', 'Épargne', 'Bilan']) { await p.locator('.side button', { hasText: t }).first().click(); await p.waitForTimeout(80); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), t) } await p.setViewportSize({ width: 390, height: 844 })
  })
  await test('Thème : sombre choisi, conservé après réouverture', async () => { await tab('Réglages'); await p.locator('label,button', { hasText: /^Sombre$/ }).first().click(); await p.reload(); await p.waitForTimeout(200); assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'sombre'); await unlock(); await shot('v60-sombre') })
  await test('16. Chemin /familledouk/, sans erreur ni contact extérieur', async () => { assert(p.url().startsWith(url)); assert.deepEqual(problems, []) })
  for (const r of results) console.log(r.join(' | ')); console.log(results.filter((r) => r[0] === 'RÉUSSI').length + '/' + results.length + ' réussis'); await browser.close(); server.close()
})()
