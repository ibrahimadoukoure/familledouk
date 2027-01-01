/**
 * Mise à jour 7.1.1 vers 8.0 : les 38 vérifications demandées, sur des données fictives. Les scénarios 2 et 38 sont couverts par les autres parcours.
 * ANCIEN=dossier de la version précédente (racine publiée), ROOT=dossier construit. Les deux sont servis sous /familledouk/.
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
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true }); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') })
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

  const num = (s) => Number(flat(s).replace(/[−‑–]/g, '-').replace(/[^\d-]/g, '')), recap = async () => Object.fromEntries(await p.locator('[data-recap]').evaluateAll((l) => l.map((e) => [e.dataset.recap, e.textContent])).then((l) => l.map(([k, v]) => [k, num(v)])))
  const line = (n) => p.locator('.dkline', { hasText: n }).first(), toast = (t) => p.locator('.toast', { hasText: t }).last().waitFor(), box = (n) => line(n).getByRole('checkbox').first(), tick = async (n) => { await box(n).click(); await p.waitForTimeout(150) }
  const valid = async () => { await p.locator('.savebar.now').getByRole('button', { name: 'Enregistrer' }).click(); await p.waitForTimeout(200) }
  const real = async (n, v, { end = false, more = false } = {}) => { const f = line(n); await f.getByLabel('Montant réel').click(); if (more) await f.getByRole('button', { name: 'Dépense en plus' }).click(); await f.getByLabel('Montant réel').fill(v); const c = f.getByLabel('C’est tout pour ce mois'); if (await c.count()) await c.setChecked(end); await valid() }
  const undo = async (n) => { const f = line(n); await f.locator('.dkname').click(); await f.getByRole('button', { name: 'Annuler la dernière saisie' }).click(); await p.waitForTimeout(200); const x = f.getByRole('button', { name: 'Fermer' }); if (await x.count()) await x.click() }
  const figs = async () => { await tab('Accueil'); return Object.fromEntries(await p.locator('.figs button').evaluateAll((l) => l.map((e) => [e.querySelector('small').textContent, e.querySelector('b').textContent])).then((l) => l.map(([k, v]) => [k, num(v)]))) }
  const answer = async (n) => { const q = p.locator('dialog.ask'); await q.waitFor(); await q.getByRole('button', { name: n, exact: true }).click(); await q.waitFor({ state: 'detached' }) }
  const esc = async () => { await p.keyboard.press('Escape'); await gone() }, same = (a, b, m = '') => assert.deepEqual(a, b, m + ' ' + JSON.stringify(a))
  const choose = async (l, n) => { const f = dlg().getByLabel(l, { exact: true }); await f.selectOption(await f.locator('option', { hasText: n }).first().getAttribute('value')) }
  const again = async () => { await p.reload(); await unlock(); await eye() }

  await test('Préparation en 7.1.1 : comptes, budget, paiement de décembre', async () => {
    await p.goto(url); await device(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor()
    await tab('Comptes'); for (const [n, t, o] of [['Courant', 'banque', '2 000 000'], ['Téléphone', 'mobile', '100 000'], ['Réserve', 'epargne', '500 000']]) { await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', n); await fill('Type', t); await fill('Solde d’ouverture', o); await fill('Date', '2026-10-01'); await send('Enregistrer') }
    await tab('Mon mois'); await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('Loyer 150 000, eau 20 000, courant 30 000 et nourriture 215 000 FCFA'); await dlg().getByRole('button', { name: /^Enregistrer 4/ }).click(); await gone()
    await tick('Logement'); await eye(); assert.equal(await solde('Courant'), '1 850 000 FCFA')
  })
  await test('1, 3, 4, 5, 36, 37. Mise à jour : données reprises, SODECI et eau minérale à 20 000, aucune duplication', async () => {
    root = next; let seen = ''; for (let i = 0; i < 6 && !/version 8/.test(seen); i++) { await p.reload(); await p.waitForTimeout(700); seen = await body() } assert(/version 8/.test(seen), seen.slice(0, 200))
    await unlock(); await eye(); assert.equal(await solde('Courant'), '1 850 000 FCFA')
    for (let i = 0; i < 2; i++) { await tab('Budget'); const t = await main(); assert.equal(t.split('SODECI').length - 1, 1, t); assert.equal(t.split('Eau minérale').length - 1, 1, t); assert(t.includes('Révisé 500 000 FCFA'), t); await again() }
    await tab('Mon mois'); const r = await recap(); assert.equal(r.planned, 500000); assert.equal(r.ticked, 150000); await shot('v80-mois')
  })
  await test('La copie d’avant mise à jour existe', async () => { await tab('Réglages'); await p.locator('summary', { hasText: 'Copies automatiques' }).click(); const t = await main(); assert(/Avant la mise à jour 8\.0/.test(t), t.slice(0, 1500)) })
  await test('6, 8. Exemple du cahier : 220 000 cochés, 280 000 restants, 44 %', async () => {
    await tab('Mon mois'); await tick('SODECI'); await tick('Eau minérale'); await tick('Électricité')
    const r = await recap(); same([r.ticked, r.paid, r.left, r.planned, r.open], [220000, 220000, 280000, 500000, 2]); assert((await p.locator('.dkticktop').innerText()).includes('44')); await shot('v80-coche')
  })
  await test('7. Décocher remet tout en place', async () => { await box('Électricité').click(); await answer('Annuler la saisie'); await p.waitForTimeout(200); let r = await recap(); same([r.ticked, r.paid, r.left], [190000, 190000, 310000]); await tick('Électricité'); r = await recap(); same([r.ticked, r.paid], [220000, 220000]) })
  await test('9. SODECI à 17 500 terminé : économie 2 500, non consommé 282 500', async () => {
    await real('SODECI', '17500', { end: true }); const r = await recap(); same([r.ticked, r.paid, r.left, r['Économies sur les postes terminés'], r['Budget non consommé']], [220000, 217500, 280000, 2500, 282500])
  })
  await test('10. Montant plus élevé : dépassement visible', async () => { await real('Électricité', '35000'); const r = await recap(); same([r.paid, r['Dépassements']], [222500, 5000]); await real('Électricité', '30000'); assert.equal((await recap())['Dépassements'], 0) })
  await test('11, 12. Paiement partiel puis second paiement : un seul engagement', async () => {
    await real('Alimentation', '50000'); let r = await recap(); same([r.paid, r.left, r.open], [267500, 230000, 2]); await real('Alimentation', '25000', { more: true }); r = await recap(); same([r.paid, r.left], [292500, 205000])
    await line('Alimentation').locator('.dkname').click(); await line('Alimentation').getByRole('button', { name: 'Détail', exact: true }).click(); assert(flat(await dlg().innerText()).includes('75 000 FCFA')); await shot('v80-detail'); await esc(); await line('Alimentation').getByRole('button', { name: 'Fermer' }).click()
  })
  await test('13, 15. Dépense non prévue : séparée, budget initial conservé', async () => {
    await p.getByLabel('Dépense non prévue').check(); const x = p.locator('.dkextra form').first(); await x.getByLabel('Motif').fill('Pneu crevé'); await x.getByLabel('Montant').fill('12 000'); await x.getByRole('button').click(); await p.waitForTimeout(300)
    assert.equal((await recap()).planned, 500000); const f = await figs(); // Santé et l'eau minérale ont rejoint le budget en cours de mois : elles sont au révisé, pas à l'initial.
    same([f['Budget initial'], f['Budget révisé'], f['Non prévues'], f['Dépenses réalisées']], [415000, 500000, 12000, 304500])
  })
  await test('14. Budget changé en cours de mois : motif exigé, avant, après et date gardés', async () => {
    await tab('Budget'); await p.getByRole('button', { name: 'Réviser' }).click(); await fill('Santé', '75000'); await dlg().getByRole('button', { name: 'Réviser', exact: true }).click(); await p.waitForTimeout(200); assert(await dlg().count(), 'le motif doit être demandé'); await fill('Motif du changement', 'Ordonnance'); await send('Réviser')
    const t = await main(); assert(t.includes('Initial 415 000 FCFA') && t.includes('Révisé 510 000 FCFA'), t.slice(0, 400)); for (const s of await p.locator('main details summary').all()) await s.click(); const u = await main(); assert(u.includes('65 000 FCFA → 75 000 FCFA') && u.includes('Ordonnance'), u); await shot('v80-budget')
  })
  await test('16. Épargne : objectif 200 000 puis versement de 200 000', async () => {
    await tab('Épargne'); await p.getByRole('button', { name: 'Fixer un objectif' }).click(); await fill('Objectif d’épargne du mois', '200000'); await send('Enregistrer')
    await p.getByRole('button', { name: 'Alimenter mon épargne' }).first().click(); const free = dlg().getByText('Montant libre'); if (await free.count()) await free.click(); await fill('Montant à verser', '200000'); await dlg().getByRole('button', { name: 'Continuer' }).click(); await dlg().getByRole('button', { name: 'Confirmer le versement' }).click(); await gone()
    const t = await main(); assert(t.includes('Épargne au début du mois 500 000 FCFA') && t.includes('Versé 200 000 FCFA') && t.includes('100 % de l’objectif'), t.slice(0, 900))
  })
  await test('17, 21. Retrait : motif obligatoire, montant au-dessus du solde refusé', async () => {
    await p.getByRole('button', { name: 'Retirer', exact: true }).first().click(); await fill('Montant', '70000'); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).click(); await p.waitForTimeout(200); assert(await dlg().locator('.error').count(), 'motif exigé')
    await fill('Motif précis', 'Réparation du toit'); await fill('Catégorie de la dépense', 'cat-reparations'); await fill('Où va cet argent', 'Artisan'); await fill('Montant', '900000'); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).click(); await p.waitForTimeout(200); assert(await dlg().locator('.error').count(), 'solde dépassé'); await shot('v80-retrait')
    await fill('Montant', '70000'); await dlg().getByLabel('À reconstituer').check(); await fill('Reconstituer avant le', '2027-02-28'); await send('Enregistrer')
    const t = await main(); assert(t.includes('Épargne nette du mois 130 000 FCFA') && t.includes('Épargne à la fin du mois 630 000 FCFA') && t.includes('65 % de l’objectif') && t.includes('Réparation du toit'), t.slice(0, 1400)); await shot('v80-epargne')
  })
  await test('19, 24. Retrait dépensé en partie : la dépense ne compte qu’une fois, le reste est visible', async () => {
    await tab('Épargne'); await p.locator('.usecard', { hasText: 'Réparation du toit' }).getByRole('button', { name: /dépense/i }).first().click(); await fill('Montant', '45000'); await send('Enregistrer')
    const c = flat(await p.locator('.usecard', { hasText: 'Réparation du toit' }).innerText()); assert(c.includes('25 000 FCFA'), c); assert.equal((await figs())['Dépenses réalisées'], 349500)
  })
  await test('20. Reconstitution partielle', async () => {
    await tab('Épargne'); await p.locator('.usecard', { hasText: 'Réparation du toit' }).getByRole('button', { name: /Reconstituer/ }).click(); await fill('Montant', '30000'); await send('Verser'); const t = await main(); assert(t.includes('dont reconstitutions 30 000 FCFA') && t.includes('À reconstituer 40 000 FCFA'), t.slice(0, 1200))
  })
  await test('18. Dépense payée directement par l’épargne : reliée, une seule fois', async () => {
    await add('Dépense payée'); await fill('Montant', '15 000'); await fill('Catégorie', 'cat-sante'); await choose('Compte', 'Réserve'); await fill('Motif précis', 'Analyses'); await fill('Où va cet argent', 'Laboratoire'); await send('Enregistrer')
    await tab('Épargne'); const t = await main(); assert(t.includes('Épargne à la fin du mois 645 000 FCFA') && t.includes('Analyses'), t.slice(0, 1400)); assert.equal((await figs())['Dépenses réalisées'], 364500)
  })
  await test('22, 23. Corriger puis annuler une opération', async () => {
    await add('Dépense payée'); await fill('Montant', '9 000'); await fill('Catégorie', 'cat-marche'); await fill('Intitulé', 'Essai à corriger'); await send('Enregistrer'); await tab('Opérations'); await p.locator('.line', { hasText: 'Essai à corriger' }).click(); await fill('Montant', '8 000'); await send('Enregistrer'); assert.equal((await figs())['Dépenses réalisées'], 372500)
    await tab('Opérations'); await p.locator('.line', { hasText: 'Essai à corriger' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); const sure = dlg().getByRole('button', { name: /Confirmer|corbeille/i }); if (await sure.count()) await sure.first().click(); await gone(); assert.equal((await figs())['Dépenses réalisées'], 364500)
  })
  await test('24 bis. Virement entre comptes : ni revenu ni dépense', async () => {
    const a = await figs(); await p.locator('.acts button', { hasText: 'Virement' }).click(); await choose('Depuis', 'Courant'); await choose('Vers', 'Téléphone'); await fill('Montant envoyé', '40000'); await send('Enregistrer'); const b = await figs()
    for (const k of ['Dépenses réalisées', 'Revenus reçus', 'Argent réel disponible', 'Épargne cumulée']) assert.equal(a[k], b[k], k)
  })
  await test('30. Accueil, registre et comptes : mêmes totaux', async () => {
    const f = await figs(); await p.locator('.figs button', { hasText: 'Dépenses réalisées' }).click(); let t = await main(); assert(t.includes('364 500 FCFA payés en décembre 2026'), t.slice(0, 700)); const a = num(await solde('Courant')), b = num(await solde('Téléphone')), e = num(await solde('Réserve')); assert.equal(a + b, f['Argent réel disponible']); assert.equal(e, f['Épargne cumulée'])
    await figs(); await p.locator('.figs button', { hasText: 'Libre après' }).click(); t = flat(await dlg().innerText()); assert.equal(f['Argent réel disponible'] - f['Reste à payer'], f['Libre après engagements'], t); await shot('v80-libre'); await esc()
  })
  await test('31. Filtres : montant, motif, source, non prévues', async () => {
    await tab('Opérations'); await p.getByLabel('Rechercher').fill('laboratoire'); let t = await main(); assert(t.includes('1 opération') && t.includes('Analyses') || t.includes('Santé'), t.slice(0, 500)); await p.getByLabel('Rechercher').fill('')
    await p.locator('details summary', { hasText: 'Filtres' }).click(); await p.getByLabel(/minimum|À partir de|min/i).first().fill('100 000'); t = await main(); assert(!t.includes('Pneu crevé') && t.includes('Logement'), t.slice(0, 900))
  })
  await test('Simulateur : réponse chiffrée, aucune donnée modifiée', async () => {
    const a = await figs(); await p.locator('.acts button', { hasText: 'Simuler' }).click(); await dlg().getByText('Pouvons-nous nous permettre cette dépense').waitFor(); await fill('Montant', '100000'); await dlg().locator('.verdict').waitFor(); let t = flat(await dlg().innerText()); assert(t.includes('Maximum sans toucher') && t.includes('Risque de déficit'), t); await shot('v80-simuler')
    await fill('Montant', '9 000 000'); await dlg().locator('.verdicttop.non').waitFor(); await esc(); same(await figs(), a)
  })
  await test('Rapprochement : écart signalé, rien d’écrit dans les dépenses, ajustement volontaire', async () => {
    const before = await figs(); await tab('Comptes'); const row = () => p.locator('.line:not(.account)', { hasText: 'Téléphone' }); await row().click(); await fill('Solde réel', '136500'); let t = flat(await dlg().innerText()); assert(/3 500 FCFA/.test(t), t); await shot('v80-rapprocher'); await send('Enregistrer le relevé')
    assert.equal(await solde('Téléphone'), '140 000 FCFA'); same(await figs(), before); await tab('Comptes'); await row().click(); await fill('Solde réel', '136500'); await dlg().getByLabel('Accepter cet écart').check(); await dlg().getByRole('button', { name: 'Enregistrer et ajuster' }).click(); await p.waitForTimeout(200); assert(await dlg().locator('.error').count(), 'motif exigé'); await fill('Motif de l’ajustement', 'Frais non relevés'); await send('Enregistrer et ajuster')
    assert.equal(flat(await p.locator('.line.account', { hasText: 'Téléphone' }).locator('strong').innerText()), '136 500 FCFA'); assert.equal((await figs())['Dépenses réalisées'], before['Dépenses réalisées'])
  })
  let file
  await test('32. Exports : CSV lisible et sauvegarde chiffrée', async () => {
    await tab('Opérations'); await p.getByRole('button', { name: 'Exporter en CSV' }).click(); const [d] = await Promise.all([p.waitForEvent('download'), answer('Exporter')]); const csv = fs.readFileSync(await d.path(), 'utf8'), l = csv.trim().split(/\r?\n/); assert(l.length > 8 && l.every((x) => x.length)); assert(/Bénéficiaire/.test(l[0]) && /Motif/.test(l[0]) && csv.includes('Analyses'), l[0])
    await tab('Réglages'); const [e] = await Promise.all([p.waitForEvent('download'), (async () => { await p.getByRole('button', { name: 'Exporter' }).first().click(); await dlg().getByLabel('Phrase secrète du fichier').fill('fichier fictif de test'); await dlg().getByLabel('Confirmer').fill('fichier fictif de test'); await dlg().getByRole('button', { name: 'Créer le fichier' }).click() })()]); file = '/tmp/v80-essai.ffos'; await e.saveAs(file); await gone().catch(() => {}); assert(!fs.readFileSync(file, 'utf8').includes('Analyses'))
  })
  await test('32 bis. Restauration : mêmes totaux après reprise du fichier', async () => {
    const a = await figs(); await tab('Réglages'); await p.getByRole('button', { name: 'Restaurer', exact: true }).click(); await dlg().getByLabel('Fichier (.ffos ou .dk)').setInputFiles(file); await fill('Phrase secrète', 'fichier fictif de test'); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByText('Sauvegarde du').waitFor(); await dlg().getByRole('button', { name: /Remplacer/ }).click(); const q = p.locator('dialog.ask'); await p.waitForTimeout(300); if (await q.count()) await q.getByRole('button').last().click(); await p.waitForTimeout(800); await eye(); same(await figs(), a)
  })
  await test('28, 29, 35. Rechargement et réouverture : tout est conservé', async () => { const a = await figs(); await p.reload(); await unlock(); await eye(); same(await figs(), a) })
  await test('25, 26. Décembre vers janvier : budget préparé, aucun paiement recopié', async () => {
    await c.clock.setFixedTime(new Date('2027-01-04T10:00:00Z')); await again(); const f = await figs(); same([f['Dépenses réalisées'], f['Budget initial'], f['Non prévues']], [0, 510000, 0]); await tab('Mon mois'); const r = await recap(); same([r.ticked, r.paid, r.left], [0, 0, 510000]); assert.equal(await p.locator('.dkline', { hasText: 'SODECI' }).count(), 1)
  })
  await test('27. Décembre : historique conservé ; clôture, protection, rapport', async () => {
    await p.getByRole('button', { name: 'Mois précédent' }).click(); assert.equal((await recap()).paid, 307500); await p.getByRole('button', { name: /^Clôturer décembre/ }).click(); await p.getByRole('button', { name: 'Confirmer la clôture' }).click(); await toast('Décembre 2026 clôturé'); assert(await box('SODECI').isDisabled())
    await p.getByRole('button', { name: 'Voir le rapport' }).click(); const t = await main(); for (const x of ['Rapport financier de décembre 2026', 'Budget par poste', 'Dépenses non prévues', 'Épargne', 'Engagements non réglés', 'Rapprochement', 'Comparaison', 'Points de vigilance', 'Pneu crevé', 'Réparation du toit']) assert(t.toLowerCase().includes(x.toLowerCase()), 'rapport sans ' + x); await shot('v80-rapport')
    await p.emulateMedia({ media: 'print' }); const pdf = await p.pdf({ format: 'A4' }); await p.emulateMedia({ media: 'screen' }); assert(pdf.length > 20000); if (shots) fs.writeFileSync(shots + '/v80-rapport.pdf', pdf)
  })
  await test('27 bis. Réouverture volontaire, motif exigé, puis nouvelle clôture', async () => {
    await tab('Mon mois'); await p.getByRole('button', { name: 'Rouvrir le mois' }).click(); await p.getByRole('button', { name: 'Rouvrir', exact: true }).click(); await p.getByText('Indiquez pourquoi').waitFor(); await p.getByLabel('Motif de la réouverture').fill('Facture oubliée'); await p.getByRole('button', { name: 'Rouvrir', exact: true }).click(); await toast('Mois rouvert'); assert(await box('SODECI').isEnabled())
    await p.getByRole('button', { name: /^Clôturer décembre/ }).click(); await p.getByRole('button', { name: 'Confirmer la clôture' }).click(); await toast('Décembre 2026 clôturé')
  })
  await test('Comparaison de deux mois', async () => { await p.getByRole('button', { name: 'Mois suivant' }).click(); await tab('Bilan'); await p.getByRole('button', { name: 'Comparer', exact: true }).or(p.getByRole('tab', { name: 'Comparer' })).first().click(); const t = await main(); assert(t.includes('Décembre 2026') && /Écart/i.test(t), t.slice(0, 600)) })
  await test('33. Affichage : aucun débordement à 320, 390, 768 et 1 366 px', async () => {
    const bad = []; for (const w of [320, 390, 768, 1366]) { await p.setViewportSize({ width: w, height: 844 }); const go = (n) => (w >= 1000 ? p.locator('nav button', { hasText: n }).first().click() : tab(n)); for (const n of ['Accueil', 'Mon mois', 'Opérations', 'Budget', 'Comptes', 'Épargne', 'Bilan']) { await go(n); await p.waitForTimeout(120); const o = await p.evaluate(() => [document.documentElement.scrollWidth - innerWidth, [...document.querySelectorAll('.figs b, .dkticks dd, .figlist b')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth).length]); if (o[0] > 0 || o[1]) bad.push([w, n, ...o]) } } await p.setViewportSize({ width: 390, height: 844 }); same(bad, [])
  })
  await test('Double appui : une seule dépense', async () => {
    const a = await figs(); await add('Dépense payée'); await fill('Montant', '3 000'); await fill('Catégorie', 'cat-marche'); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).evaluate((b) => { b.click(); b.click() }); await gone(); assert.equal((await figs())['Dépenses réalisées'], a['Dépenses réalisées'] + 3000)
  })
  await test('34. Aucune erreur JavaScript, aucune requête hors du site', async () => same(problems, []))
  for (const r of results) console.log(r.join(' | ')); await browser.close(); server.close(); process.exit(results.some((r) => r[0] === 'ÉCHOUÉ') ? 1 : 0)
})()
