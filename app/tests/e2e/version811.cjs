/** 8.1.1 : solde de fin de mois pour un mois passé, et vraie date de paie. Données fictives. ROOT=dossier construit. Avec ANCIEN=racine de la 8.1 : correction automatique. */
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

  const num = (s) => Number(flat(s).replace(/[^\d]/g, ''))
  await test('Salaire réglé fin décembre, compté d’office le 1er janvier', async () => {
    if (!process.env.ANCIEN) root = next; await p.goto(url); await device(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor()
    await tab('Comptes'); await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', 'Courant'); await fill('Type', 'banque'); await fill('Solde d’ouverture', '90 000'); await fill('Date', '2026-12-01'); await send('Enregistrer')
    await tab('Accueil'); await p.getByRole('button', { name: /Régler les salaires/ }).click(); await dlg().locator('input[inputmode]').first().fill('300 000'); await dlg().locator('input[type=date]').first().fill('2027-01-01'); await shot('811-salaire'); await send('Enregistrer')
    await c.clock.setFixedTime(new Date('2027-01-01T10:00:00Z')); await p.reload(); await unlock(); await eye(); await p.waitForTimeout(400); assert.equal(num(await solde('Courant')), 390000); if (process.env.ANCIEN) return; const t = flat(await p.locator('.paydayline').innerText()); assert(t.includes('300 000 FCFA'), t); await shot('811-janvier')
  })
  if (process.env.ANCIEN) await test('Mise à jour : le salaire du 1er janvier se retire seul, avec copie, et revient le 31', async () => {
    root = next; let seen = ''; for (let i = 0; i < 6 && !/version 8\.1\.1/.test(seen); i++) { await p.reload(); await p.waitForTimeout(700); seen = await body() } assert(/version 8\.1\.1/.test(seen), seen.slice(0, 200)); await unlock(); await eye(); await p.getByText('payé en fin de mois').first().waitFor(); await shot('811-maj')
    assert.equal(num(await solde('Courant')), 90000); await tab('Réglages'); await p.getByText('Avant la correction des salaires').first().waitFor({ state: 'attached' }); await p.reload(); await unlock(); await eye(); await p.waitForTimeout(400); assert.equal(num(await solde('Courant')), 90000)
    await c.clock.setFixedTime(new Date('2027-01-31T10:00:00Z')); await p.reload(); await unlock(); await eye(); await p.waitForTimeout(400); assert.equal(num(await solde('Courant')), 390000)
  }); else {
  await test('Décembre montre son solde de fin de mois, sur les comptes et l’accueil', async () => {
    await p.getByRole('button', { name: 'Mois précédent' }).click(); const t = await main(); assert(t.includes('Soldes au 31/12/2026') && t.includes('90 000 FCFA') && !t.includes('390 000'), t.slice(0, 500)); assert.equal(await p.locator('.paydayline').count(), 0); await shot('811-decembre')
    await p.locator('.line.account', { hasText: 'Courant' }).click(); assert(!flat(await dlg().innerText()).includes('300 000')); await p.keyboard.press('Escape'); await gone()
    await tab('Accueil'); const a = flat(await p.locator('.saver').innerText()); assert(a.includes('Au 31/12/2026') && a.includes('90 000 FCFA') && !a.includes('390 000'), a); await p.getByRole('button', { name: 'Mois suivant' }).click()
  })
  await test('Vraie date de paie : le salaire repart, puis revient seul ce jour-là', async () => {
    await tab('Comptes'); await p.getByRole('button', { name: 'Changer la date' }).click(); await shot('811-date'); await dlg().getByRole('button', { name: 'Fin du mois' }).click(); assert.equal(await dlg().locator('input[type=date]').inputValue(), '2027-01-31'); await send('Enregistrer'); assert.equal(num(await solde('Courant')), 90000); assert.equal(await p.locator('.paydayline').count(), 0)
    await p.reload(); await unlock(); await eye(); await p.waitForTimeout(400); assert.equal(num(await solde('Courant')), 90000)
    await c.clock.setFixedTime(new Date('2027-01-31T10:00:00Z')); await p.reload(); await unlock(); await eye(); await p.waitForTimeout(400); assert.equal(num(await solde('Courant')), 390000)
    for (const w of [320, 390]) { await p.setViewportSize({ width: w, height: 844 }); assert((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0) }
  })
  }
  await test('Aucune erreur', async () => assert.deepEqual(problems, []))
  for (const r of results) console.log(r.join(' | ')); await browser.close(); server.close(); process.exit(results.some((r) => r[0] === 'ÉCHOUÉ') ? 1 : 0)
})()
