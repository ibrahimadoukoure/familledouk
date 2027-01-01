/**
 * 8.0 vers la version construite : un budget sans eau minérale la reçoit une seule fois, ce mois-ci et les suivants, dans tous les écrans. Données fictives.
 * ANCIEN=racine de la 8.0, ROOT=dossier construit.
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

  const num = (s) => Number(flat(s).replace(/[^\d]/g, '')), here = async () => { const t = await main(); assert.equal(t.split('Eau minérale').length - 1, 1, t.slice(0, 900)); return t }
  await test('Préparation en 8.0 : budget sans eau minérale, décembre clôturé, février déjà prêt', async () => {
    await p.goto(url); await device(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor()
    await tab('Comptes'); await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', 'Courant'); await fill('Type', 'banque'); await fill('Solde d’ouverture', '900 000'); await fill('Date', '2026-10-01'); await send('Enregistrer')
    await tab('Mon mois'); await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('Loyer 150 000, sodeci 20 000 et courant 30 000 FCFA'); await dlg().getByRole('button', { name: /^Enregistrer 3/ }).click(); await gone()
    await c.clock.setFixedTime(new Date('2027-01-02T10:00:00Z')); await p.reload(); await unlock(); await eye(); await p.waitForTimeout(400); await tab('Mon mois'); await p.getByRole('button', { name: 'Mois précédent' }).click(); await p.getByRole('button', { name: /^Clôturer décembre/ }).click(); await p.locator('.dkextra form input[inputmode=numeric]').last().fill('0'); await p.getByRole('button', { name: 'Confirmer la clôture' }).click(); await p.getByText('Décembre 2026 est clôturé').waitFor(); await p.getByRole('button', { name: 'Mois suivant' }).click()
    await tab('Budget'); await p.getByRole('button', { name: 'Mois suivant' }).click(); await p.getByRole('button', { name: 'Préparer' }).click(); await send('Accepter ce budget'); await p.getByRole('button', { name: 'Mois précédent' }).click(); assert(!(await main()).includes('Eau minérale'))
  })
  await test('La mise à jour ajoute la ligne une seule fois, au budget de janvier, février et mars', async () => {
    root = next; let seen = ''; for (let i = 0; i < 6 && !/version 8\.0\.1/.test(seen); i++) { await p.reload(); await p.waitForTimeout(700); seen = await body() } assert(/version 8\.0\.1/.test(seen), seen.slice(0, 200)); await unlock(); await eye()
    await p.reload(); await unlock(); await eye(); await tab('Budget')
    assert((await here()).includes('Révisé 285 000 FCFA')); await p.getByRole('button', { name: 'Mois suivant' }).click(); assert((await here()).includes('285 000 FCFA'))
    await p.getByRole('button', { name: 'Mois suivant' }).click(); await p.getByRole('button', { name: 'Préparer' }).click(); assert.equal(num(await dlg().getByLabel('Eau minérale (FCFA)').inputValue()), 20000); await send('Accepter ce budget'); await here(); await p.getByRole('button', { name: 'Mois précédent' }).click(); await p.getByRole('button', { name: 'Mois précédent' }).click()
  })
  await test('Décembre, clôturé, la reçoit aussi et reste clôturé', async () => {
    await p.getByRole('button', { name: 'Mois précédent' }).click(); await here().catch(async () => { const t = await main(); assert(t.includes('Eau minérale 0 FCFA / 20 000 FCFA'), t) }); await tab('Mon mois'); await p.getByText('Décembre 2026 est clôturé').waitFor(); assert.equal(await p.locator('.dkline', { hasText: 'Eau minérale' }).count(), 1); await shot('eau-decembre'); await p.getByRole('button', { name: 'Mois suivant' }).click(); assert.equal(await solde('Courant'), '900 000 FCFA')
  })
  await test('Elle compte dans Mon mois, l’accueil et le rapport, et se coche', async () => {
    await tab('Mon mois'); assert.equal(await p.locator('.dkline', { hasText: 'Eau minérale' }).count(), 1); assert.equal(num(await p.locator('[data-recap=planned]').innerText()), 285000); await shot('eau-mois')
    await p.locator('.dkline', { hasText: 'Eau minérale' }).getByRole('checkbox').first().click(); await p.waitForTimeout(200); assert.equal(num(await p.locator('[data-recap=paid]').innerText()), 20000)
    await tab('Accueil'); const a = await main(); assert(a.includes('Budget révisé 285 000 FCFA') && a.includes('Dépenses réalisées 20 000 FCFA'), a.slice(0, 900)); await tab('Bilan'); await p.getByRole('button', { name: 'Rapport', exact: true }).or(p.getByRole('tab', { name: 'Rapport' })).first().click(); assert((await main()).includes('Eau minérale'))
  })
  await test('Retirée volontairement, elle ne revient pas', async () => {
    await tab('Mon mois'); await p.locator('.dkline', { hasText: 'Eau minérale' }).getByRole('checkbox').first().click(); await p.locator('dialog.ask').getByRole('button', { name: 'Annuler la saisie' }).click(); await p.waitForTimeout(200)
    await tab('Budget'); await p.getByRole('button', { name: 'Réviser' }).click(); await dlg().getByRole('button', { name: 'Retirer Eau minérale' }).click(); await fill('Motif du changement', 'Essai'); await send('Réviser'); await p.reload(); await unlock(); await p.waitForTimeout(500); await tab('Mon mois'); assert.equal(await p.locator('.dkline', { hasText: 'Eau minérale' }).count(), 0)
  })
  await test('Aucune erreur', async () => assert.deepEqual(problems, []))
  for (const r of results) console.log(r.join(' | ')); await browser.close(); server.close(); process.exit(results.some((r) => r[0] === 'ÉCHOUÉ') ? 1 : 0)
})()
