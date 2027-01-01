/**
 * 8.0.1 vers 8.1 : l'argent non utilisé quitte l'épargne dans tous les écrans, sans changer une seule opération. Données fictives.
 * ANCIEN=racine de la 8.0.1, ROOT=dossier construit.
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert')
const next = process.env.ROOT ?? path.join(__dirname, '../../dist'), shots = process.env.SHOTS, PASS = 'quatre mots fictifs ici'
let root = process.env.ANCIEN
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' }
let pageRef
const results = [], problems = [], flat = (s) => s.replace(/[\s\u00a0\u202f]+/g, ' ')
const test = async (n, f) => { if (process.env.FAST && results.some((r) => r[0] === 'ÉCHOUÉ')) return; try { await f(); results.push(['RÉUSSI', n]) } catch (e) { if (shots) await pageRef?.screenshot({ path: `${shots}/echec.png` }).catch(() => {}); results.push(['ÉCHOUÉ', n, String(e.message).split('\n').slice(0, 5).join(' ')]) } }
;(async () => {
  const server = http.createServer((q, r) => {
    if (q.url === '/api/sync') { r.setHeader('content-type', 'application/json'); return r.end('{"first":true}') }
    const u = q.url.split('?')[0]; if (!u.startsWith('/familledouk/')) { r.statusCode = 404; return r.end() }
    const f = path.join(root, u === '/familledouk/' ? 'index.html' : path.basename(u)); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() }
    r.setHeader('content-type', TYPES[path.extname(f)] ?? 'application/octet-stream'); r.end(fs.readFileSync(f))
  }).listen(0)
  const url = `http://localhost:${server.address().port}/familledouk/`, browser = await chromium.launch()
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true }); await c.clock.install({ time: new Date('2026-12-28T10:00:00Z') })
  const p = pageRef = await c.newPage(); p.setDefaultTimeout(3000); p.on('pageerror', (e) => problems.push(e.message)); p.on('request', (q) => q.url().startsWith('http') && !q.url().startsWith(url) && !q.url().endsWith('/api/sync') && problems.push('hors du chemin : ' + q.url()))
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

  const num = (s) => Number(flat(s).replace(/[^\d]/g, '')), saver = async (n) => flat(await p.locator('.saver .saverinfo', { hasText: n }).innerText())
  await test('Préparation en 8.0.1 : une épargne, décembre terminé et pas encore clôturé', async () => {
    await p.goto(url); await device(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor()
    for (const [n, t, a] of [['Courant', 'banque', '900 000'], ['Réserve', 'epargne', '200 000']]) { await tab('Comptes'); await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', n); await fill('Type', t); await fill('Solde d’ouverture', a); await fill('Date', '2026-10-01'); await send('Enregistrer') }
    await tab('Mon mois'); await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('Loyer 150 000, sodeci 20 000 et courant 30 000 FCFA'); await dlg().getByRole('button', { name: /^Enregistrer 3/ }).click(); await gone()
    await p.locator('.dkline', { hasText: 'Logement' }).getByRole('checkbox').first().click(); await p.waitForTimeout(300)
    await c.clock.setFixedTime(new Date('2027-01-02T10:00:00Z')); await p.reload(); await unlock(); await eye(); await p.waitForTimeout(400); await tab('Mon mois')
  })
  await test('Après la mise à jour, l’accueil annonce ce qui attend d’être mis à part', async () => {
    root = next; let seen = ''; for (let i = 0; i < 6 && !/version 8\.1/.test(seen); i++) { await p.reload(); await p.waitForTimeout(700); seen = await body() } assert(/version 8\.1/.test(seen), seen.slice(0, 200)); await unlock(); await eye()
    await tab('Accueil'); assert((await saver('Mon épargne')).includes('200 000 FCFA')); const t = await saver('Non utilisé'); assert(/0 FCFA · à mettre à part [1-9]/.test(t), t); await shot('81-accueil-avant')
    await p.locator('.saver .saverinfo', { hasText: 'Non utilisé' }).click(); await p.locator('.unusedcard .line', { hasText: 'Décembre 2026' }).click(); await p.locator('#non-utilise').waitFor()
  })
  let kept = 0
  await test('La clôture remplit « Non utilisé » et ne touche pas l’épargne', async () => {
    await p.getByRole('button', { name: /^Clôturer décembre/ }).click(); await p.getByRole('button', { name: 'Confirmer la clôture' }).click(); await p.locator('#non-utilise', { hasText: 'Mis à part en tout' }).waitFor()
    kept = num(await p.locator('#non-utilise .dkunspentline', { hasText: 'Mis à part en tout' }).locator('b').innerText()); assert(kept > 0); await p.locator('#non-utilise').scrollIntoViewIfNeeded(); await shot('81-mois')
    await tab('Épargne'); assert.equal(num(await p.locator('.purse .big').innerText()), 200000); assert.equal(num(await p.locator('.unusedcard .sub strong').innerText()), kept); assert(!flat(await p.locator('section', { hasText: 'Disponible par épargne' }).last().innerText()).includes('Cagnotte')); await shot('81-epargne')
    await tab('Accueil'); assert((await saver('Mon épargne')).includes('200 000 FCFA')); assert.equal(num((await saver('Non utilisé'))), kept); await p.locator('.saver').scrollIntoViewIfNeeded(); await shot('81-accueil')
    await tab('Comptes'); const g = flat(await p.locator('section', { has: p.getByRole('heading', { name: 'Épargne', exact: true }) }).last().innerText()); assert(g.includes('200 000 FCFA') && !g.includes('Cagnotte'), g); assert(flat(await p.locator('section', { has: p.getByRole('heading', { name: 'Non utilisé', exact: true }) }).last().innerText()).includes('Budget non utilisé')); await shot('81-comptes')
  })
  await test('Mettre à l’épargne : un versement, total inchangé', async () => {
    await tab('Épargne'); await p.locator('.unusedcard').getByRole('button', { name: 'Mettre à l’épargne' }).click(); await fill('Montant envoyé', '10 000'); await send('Enregistrer')
    assert.equal(num(await p.locator('.purse .big').innerText()), 210000); assert.equal(num(await p.locator('.unusedcard .sub strong').innerText()), kept - 10000); assert((await main()).includes('Versé en tout 10 000 FCFA'))
  })
  await test('Utiliser le non utilisé : motif demandé, dépense liée, épargne intacte', async () => {
    await p.locator('.unusedcard').getByRole('button', { name: 'Utiliser' }).click(); assert((await dlg().innerText()).includes('Utiliser l’argent non utilisé')); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).click(); assert(await dlg().count())
    const to = dlg().getByLabel('Vers', { exact: true }); await to.selectOption({ label: await to.locator('option', { hasText: 'Courant' }).innerText() }); await fill('Montant envoyé', '5 000'); await dlg().getByLabel(/^(Pourquoi|Motif)/).first().fill('Pharmacie'); const k = dlg().getByLabel('Catégorie de la dépense'); await k.selectOption({ index: 1 }); await dlg().getByLabel('Où va cet argent').fill('Pharmacie'); await dlg().getByLabel('La dépense est déjà faite').check(); await shot('81-utiliser'); await send('Enregistrer')
    assert.equal(num(await p.locator('.purse .big').innerText()), 210000); assert.equal(num(await p.locator('.unusedcard .sub strong').innerText()), kept - 15000); const t = await main(); assert(t.includes('Utilisations du non utilisé') && t.includes('Retiré en tout 0 FCFA'), t.slice(0, 700)); await p.reload(); await unlock(); await eye(); await tab('Épargne'); assert.equal(num(await p.locator('.unusedcard .sub strong').innerText()), kept - 15000)
  })
  await test('Rapport de janvier : trois montants séparés, et la largeur tient', async () => {
    await tab('Bilan'); await p.getByRole('button', { name: 'Rapport', exact: true }).first().click(); const t = flat(await p.locator('#rapport').innerText()); assert(t.includes('Non utilisé, mis à part'), t.slice(0, 600)); await shot('81-rapport')
    for (const w of [320, 390, 1280]) { await p.setViewportSize({ width: w, height: 844 }); for (const n of ['Accueil', 'Épargne', 'Comptes', 'Mon mois']) { w === 1280 ? await p.locator('nav:visible button', { hasText: n }).first().click() : await tab(n); const o = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert(o <= 0, `${n} ${w} : ${o}`); if (w === 1280) { if (n === 'Accueil') await p.locator('.saver').scrollIntoViewIfNeeded(); await shot('81-large-' + n) } } }
  })
  await test('Aucune erreur', async () => assert.deepEqual(problems, []))
  for (const r of results) console.log(r.join(' | ')); await browser.close(); server.close(); process.exit(results.some((r) => r[0] === 'ÉCHOUÉ') ? 1 : 0)
})()
