/**
 * Parcours de bout en bout sur le fichier livré (../v2/index.html), au format téléphone, avec des données fictives.
 * Prérequis : Playwright et Chromium disponibles. SHOTS=dossier enregistre des captures.
 * PART=1 à 10 n'exécute qu'une partie : elles sont indépendantes et peuvent tourner en parallèle.
 * FAST=1 s'arrête au premier échec.
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert')
const root = process.env.ROOT ?? path.join(__dirname, '../../dist'), shots = process.env.SHOTS
const PASS = 'quatre mots fictifs ici', FILE = 'phrase du fichier fictive'
const results = []
let part = 1
async function test(name, fn) {
  if (process.env.PART && part && String(part) !== process.env.PART) return
  try { await fn(); results.push(['RÉUSSI', name]) } catch (e) { results.push(['ÉCHOUÉ', name, String(e.message).split('\n').slice(0, 4).join(' ')]); if (process.env.FAST) { for (const r of results) console.log(r.join(' | ')); process.exit(1) } }
}
;(async () => {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.bin': 'application/octet-stream' }
  const server = http.createServer((q, r) => { if (q.url === '/api/sync') { r.setHeader('content-type', 'application/json'); return r.end('{"first":true}') } const f = path.join(root, q.url === '/' ? 'index.html' : path.basename(q.url)); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() } r.setHeader('content-type', TYPES[path.extname(f)]); r.end(fs.readFileSync(f)) }).listen(0)
  const url = `http://localhost:${server.address().port}/`
  const browser = await chromium.launch(), problems = []
  const watch = (p) => { p.setDefaultTimeout(3500); p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/favicon/.test(m.text() + m.location().url) && problems.push(m.text())); p.on('dialog', (d) => { problems.push('boîte du navigateur : ' + d.message()); void d.accept() }) }
  /** Construite avec le partage, la page l'ouvre en premier sur un appareil neuf : ces parcours portent sur le budget gardé sur l'appareil. */
  const onDevice = async (p) => { const b = p.getByRole('button', { name: /^(Budget de cet appareil|Ouvrir le budget gardé sur cet appareil)$/ }), f = p.getByLabel('Phrase secrète'); await b.or(f).first().waitFor(); if (await b.isVisible()) await b.click() }
  const open = async (opts = {}) => { const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true, ...opts }); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') }); const p = await c.newPage(); watch(p); await p.goto(url); await onDevice(p); return [c, p] }
  let [ctx, p] = await open()
  const flat = (s) => s.replace(/[\s\u00a0\u202f]+/g, ' ')
  const dlg = () => p.locator('dialog[open]')
  /** Répond à une question posée dans la fenêtre de l'application. */
  const answer = async (name, text) => { const q = p.locator('dialog.ask'); await q.waitFor(); if (text) assert(flat(await q.innerText()).includes(text), flat(await q.innerText())); await q.getByRole('button', { name, exact: true }).click(); await q.waitFor({ state: 'detached' }) }
  const fill = async (label, v, scope = dlg()) => { const f = scope.getByLabel(label, { exact: false }).first(); (await f.evaluate((e) => e.tagName)) === 'SELECT' ? await f.selectOption(v) : await f.fill(v) }
  const send = async (name) => { await dlg().getByRole('button', { name, exact: true }).click(); await dlg().waitFor({ state: 'detached' }) }
  const NAMES = { Journal: 'Opérations', Charges: 'Factures', Accueil: 'Vue détaillée' }
  /** Salaires, soldes et épargne sont masqués à chaque ouverture : l'œil de l'en-tête les montre. */
  const reveal = async () => { const b = p.locator('header').getByRole('button', { name: 'Afficher les montants masqués' }); if (await b.count() && !(await dlg().count())) await b.click() }
  /** Sur téléphone, les graphiques de « Mon mois » sont pliés à l'ouverture. */
  const charts = async () => { const s = p.locator('#graphique:not([open]) > summary'); if (await s.count() && await s.isVisible()) { await s.click(); await p.evaluate(() => scrollTo(0, 0)) } }
  const tab = async (name, show = true) => {
    const n = NAMES[name] ?? name
    if (show) await reveal()
    if ((p.viewportSize()?.width ?? 0) >= 1000) return p.locator('.side button', { hasText: n }).click()
    if (['Mon mois', 'Tableau', 'Épargne'].includes(n)) { await p.locator('.tabs button', { hasText: n === 'Tableau' ? 'Accueil' : n }).click(); return n === 'Mon mois' ? charts() : undefined }
    await p.locator('.tabs button', { hasText: 'Menu' }).click(); await dlg().locator('button', { hasText: n }).click(); await dlg().waitFor({ state: 'detached' })
  }
  const steps = async (n) => { await p.waitForTimeout(80); assert.equal(await p.locator('.steps li.ok').count(), n) }
  const more = () => p.getByText('Tous les indicateurs du mois').click()
  /** Restauration : une question précède le remplacement si le budget contient déjà quelque chose. */
  const swap = async () => { await dlg().getByRole('button', { name: 'Remplacer par cette sauvegarde' }).click(); const q = p.locator('dialog.ask'); await p.waitForTimeout(250); if (await q.isVisible()) await q.getByRole('button', { name: 'Remplacer', exact: true }).click(); await dlg().first().waitFor({ state: 'detached' }) }
  const add = async (n) => { await p.locator('.add:visible').click(); await dlg().getByRole('button', { name: n }).click() }
  const mode = (n) => dlg().locator('.choice label', { hasText: new RegExp('^' + n + '$') }).click()
  const main = async () => (await reveal(), flat(await p.locator('main').innerText()))
  /** Un graphique se dessine une fois sa largeur mesurée : attendre ses repères avant de comparer deux lectures de la page. */
  const drawn = async () => { await p.mouse.move(0, 0); await p.locator('main svg text').first().waitFor(); return main() }
  const has = async (t) => { const x = await main(); assert(x.includes(t), `attendu « ${t} », observé : ${x.slice(0, 500)}`) }
  const shot = async (n) => { if (shots) { await p.waitForTimeout(100); await p.screenshot({ path: `${shots}/${n}.png` }) } }
  const solde = async (name) => { await tab('Comptes'); return flat(await p.locator('.line', { hasText: name }).first().locator('strong').innerText()) }
  /** Les parties 3 à 10 portent surtout sur « Mon mois » : l'ouverture se fait sur l'accueil, montants masqués. */
  let onMonth = false
  const land = async () => { await reveal(); if (onMonth) await tab('Mon mois') }
  const unlock = async (pass = PASS) => { await p.getByLabel('Phrase secrète').fill(pass); await p.getByRole('button', { name: 'Déverrouiller' }).click(); await p.locator('.top').waitFor(); await land() }

  await test('Création du coffre : phrase courte refusée, puis acceptée', async () => {
    await p.getByLabel('Phrase secrète').fill('court'); await p.getByRole('button', { name: 'Créer' }).click(); await p.getByText('au moins 12 caractères').waitFor()
    await shot('0-creation')
    await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer' }).click(); await p.locator('.top').waitFor()
  })
  await test('Comptes : trois comptes FCFA et un compte CAD avec soldes d’ouverture', async () => {
    await tab('Comptes')
    for (const [n, t, c, o] of [['Banque foyer', 'banque', 'XOF', '500 000'], ['Épargne foyer', 'epargne', 'XOF', '100 000'], ['Orange Money', 'mobile', 'XOF', '50 000']]) {
      await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', n); await fill('Type', t); await fill('Devise', c); await fill('Solde d’ouverture', o); await send('Enregistrer')
    }
    assert.equal(await solde('Banque foyer'), '500 000 FCFA')
  })
  await test('Erreur de saisie : message affiché et saisie conservée', async () => {
    await add('Dépense payée'); await fill('Montant', '12,5'); await fill('Catégorie', 'cat-marche'); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).click()
    await dlg().getByText('Montant illisible').waitFor(); assert.equal(await dlg().getByLabel('Montant').first().inputValue(), '12,5')
    await shot('1-erreur'); await dlg().getByRole('button', { name: 'Fermer' }).click(); await answer('Fermer')
  })
  await test('Revenus : salaire encaissé et revenu attendu séparés', async () => {
    await add('Revenu'); await fill('Montant', '600 000'); await send('Enregistrer')
    await add('Revenu'); await fill('Montant', '400000'); await mode('Madame DOUKOURE'); await fill('Source', 'rev-4'); await mode('Attendu'); await send('Enregistrer')
    await tab('Accueil'); await has('Revenus encaissés 600 000 FCFA'); await more(); await has('Revenus attendus 400 000 FCFA')
    assert.equal(await solde('Banque foyer'), '1 100 000 FCFA')
  })
  await test('A. Électricité prévue 30 000, payée 32 500 : un seul débit', async () => {
    await add('Charge récurrente'); await fill('Catégorie', 'cat-electricite'); await fill('Intitulé', 'CIE'); await fill('Montant prévu', '30000'); await fill('Première échéance', '2026-12-20'); await send('Enregistrer')
    assert.equal(await solde('Banque foyer'), '1 100 000 FCFA')
    await tab('Charges'); await has('Prévues, à confirmer (1)'); await p.locator('.bill', { hasText: 'CIE' }).getByRole('button', { name: 'Confirmer', exact: true }).click()
    await fill('Montant', '32500'); await send('Enregistrer'); await has('Payées (1)')
    assert(!(await main()).includes('à confirmer (')); assert.equal(await solde('Banque foyer'), '1 067 500 FCFA')
  })
  await test('B. Deux factures SODECI différentes, dont une à payer', async () => {
    await add('Dépense payée'); await fill('Montant', '14250'); await fill('Catégorie', 'cat-eau'); await fill('Intitulé', 'SODECI 1'); await send('Enregistrer')
    await add('Facture à payer'); await fill('Montant', '18900'); await fill('Catégorie', 'cat-eau'); await fill('Intitulé', 'SODECI 2'); await fill('Échéance', '2026-12-30'); await send('Enregistrer')
    await tab('Journal'); await has('14 250 FCFA'); await has('18 900 FCFA'); assert.equal(await solde('Banque foyer'), '1 053 250 FCFA')
  })
  await test('Paiement partiel puis solde de la facture', async () => {
    await tab('Charges'); const bill = () => p.locator('.bill', { hasText: 'SODECI 2' })
    await bill().getByRole('button', { name: 'Payer', exact: true }).click(); await fill('Montant', '8900'); await send('Confirmer'); await has('payé 8 900 FCFA sur 18 900 FCFA')
    await bill().getByRole('button', { name: 'Payer', exact: true }).click(); assert.equal(flat(await dlg().getByLabel('Montant').first().inputValue()), '10 000'); await send('Confirmer')
    assert.equal(await solde('Banque foyer'), '1 034 350 FCFA')
  })
  await test('C. Aide-ménagère proposée en janvier, aucun paiement automatique', async () => {
    await add('Charge récurrente'); await fill('Catégorie', 'cat-menage'); await fill('Montant prévu', '60000'); await fill('Première échéance', '2026-12-28'); await send('Enregistrer')
    await tab('Charges'); await has('Aide-ménagère Prévu le 28/12/2026'); await p.getByRole('button', { name: 'Mois suivant' }).click(); await has('Prévu le 28/01/2027'); await p.getByRole('button', { name: 'Mois précédent' }).click()
    await shot('2-charges'); assert.equal(await solde('Banque foyer'), '1 034 350 FCFA')
  })
  await test('D. Santé : journal, budget, compte et bilan', async () => {
    await tab('Budget'); await p.getByRole('button', { name: 'Préparer' }).click(); await fill('Revenus prévus', '1000000'); await fill('Ajouter un poste', 'cat-sante'); await fill('Santé', '40000'); await send('Accepter ce budget')
    await add('Dépense payée'); await fill('Montant', '12000'); await fill('Catégorie', 'cat-pharmacie'); await fill('Moyen de paiement', 'Orange Money'); await fill('Compte', await p.locator('dialog select[name=accountId] option', { hasText: 'Orange' }).getAttribute('value')); await send('Enregistrer')
    await has('Santé 12 000 FCFA / 40 000 FCFA'); await shot('3-budget'); assert.equal(await solde('Orange Money'), '38 000 FCFA')
    await tab('Journal'); await has('Pharmacie'); await tab('Bilan'); await has('Pharmacie 12 000 FCFA')
  })
  await test('G. Correction d’une dépense : un seul débit, historique consultable', async () => {
    await tab('Journal'); await p.locator('.line', { hasText: 'Pharmacie' }).click(); await fill('Montant', '15000'); await send('Enregistrer')
    assert.equal(await p.locator('.line', { hasText: 'Pharmacie' }).count(), 1); await p.locator('.line', { hasText: 'Pharmacie' }).click(); await dlg().getByText('Historique (2)').click(); await dlg().getByText('montant 12000').waitFor(); await dlg().getByRole('button', { name: 'Fermer' }).click()
    assert.equal(await solde('Orange Money'), '35 000 FCFA')
  })
  await test('F. Courant vers épargne : aucune richesse créée', async () => {
    await add('Virement'); const opt = (t) => p.locator('dialog select[name=toId] option', { hasText: t }).getAttribute('value')
    await fill('Depuis', await opt('Banque foyer')); await fill('Vers', await opt('Épargne foyer')); await fill('Montant envoyé', '50000'); await send('Enregistrer')
    assert.equal(await solde('Banque foyer'), '984 350 FCFA'); assert.equal(await solde('Épargne foyer'), '150 000 FCFA')
    await tab('Accueil'); await has('Revenus encaissés 600 000 FCFA'); await more(); await has('Épargne du mois 50 000 FCFA')
  })
  await test('Double clic sur Enregistrer : une seule opération', async () => {
    await add('Dépense payée'); await fill('Montant', '1000'); await fill('Catégorie', 'cat-divers'); await fill('Intitulé', 'Unique'); await fill('Compte', await p.locator('dialog select[name=accountId] option', { hasText: 'Banque foyer' }).getAttribute('value'))
    await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).dblclick(); await dlg().waitFor({ state: 'detached' }); await tab('Journal'); assert.equal(await p.locator('.line', { hasText: 'Unique' }).count(), 1)
  })
  await test('Suppression confirmée puis restauration depuis la corbeille', async () => {
    await p.locator('.line', { hasText: 'Unique' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); await dlg().waitFor({ state: 'detached' }); assert.equal(await solde('Banque foyer'), '984 350 FCFA')
    await tab('Réglages'); await p.getByText('1 fiche').click(); await p.locator('.bill', { hasText: 'Unique' }).getByRole('button', { name: 'Restaurer' }).click(); await p.getByText('Fiche restaurée').waitFor(); assert.equal(await solde('Banque foyer'), '983 350 FCFA')
  })
  await test('Devises : sans taux, montants séparés ; avec taux, totaux convertis et datés', async () => {
    await tab('Comptes'); await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', 'Compte Canada'); await fill('Devise', 'CAD'); await fill('Solde d’ouverture', '1000,00'); await send('Enregistrer')
    await tab('Accueil'); await has('1 000,00 $ CA (sans taux)'); await has('Aucun taux XOF/CAD')
    await tab('Devises'); await p.getByRole('button', { name: '+ Taux' }).click(); await fill('1 dollar canadien', '410,25'); await fill('Source', 'Taux fictif de test'); await send('Enregistrer')
    await has('≈ 41 025 FCFA'); await p.getByRole('button', { name: /Inverser/ }).click(); await p.getByLabel('Montant en FCFA').fill('41025'); await has('≈ 100,00 $ CA')
    await tab('Accueil'); await has('au taux du 25/12/2026 : 1 $ CA = 410,25 FCFA'); assert(!(await main()).includes('sans taux'))
  })
  await test('Change réel avec frais : montants réels, pas de revenu', async () => {
    await add('Virement'); const opt = (s, t) => p.locator(`dialog select[name=${s}] option`, { hasText: t }).getAttribute('value')
    await fill('Depuis', await opt('fromId', 'Banque foyer')); await fill('Vers', await opt('toId', 'Compte Canada')); await fill('Montant envoyé', '200000'); await fill('Montant réellement reçu', '478'); await dlg().locator('[name=fees]').fill('5000'); await fill('Établissement', 'Banque fictive')
    await shot('4-change'); await dlg().getByText('418,410042').waitFor(); await send('Enregistrer')
    assert.equal(await solde('Banque foyer'), '778 350 FCFA'); assert.equal(await solde('Compte Canada'), '1 478,00 $ CA'); await tab('Accueil'); await has('Revenus encaissés 600 000 FCFA')
  })
  await test('E. Catégorie personnalisée conservée après fermeture et réouverture', async () => {
    await tab('Catégories'); await p.getByRole('button', { name: '+ Catégorie' }).click(); await fill('Nom', 'Tontine'); await send('Enregistrer')
    await p.reload(); await p.getByLabel('Phrase secrète').fill('mauvaise phrase'); await p.getByRole('button', { name: 'Déverrouiller' }).click(); await p.getByText('Phrase secrète incorrecte').waitFor(); await unlock()
    assert.equal(await solde('Banque foyer'), '778 350 FCFA'); await add('Dépense payée'); assert.equal(await dlg().locator('option', { hasText: 'Tontine' }).count(), 1); await dlg().getByRole('button', { name: 'Fermer' }).click()
  })
  await test('H. Budget de janvier sans effet sur décembre', async () => {
    await tab('Budget'); const dec = await main(); await p.getByRole('button', { name: 'Mois suivant' }).click(); await p.getByRole('button', { name: 'Préparer' }).click(); assert.equal(await dlg().getByLabel('Aide-ménagère', { exact: false }).first().inputValue().then(flat), '60 000')
    await fill('Santé', '90000'); await send('Accepter ce budget'); await has('Santé 0 FCFA / 90 000 FCFA'); await p.getByRole('button', { name: 'Mois précédent' }).click(); assert.equal(await main(), dec)
  })
  await test('Stockage : aucune donnée lisible en clair', async () => {
    const raw = await p.evaluate(() => new Promise((ok) => { const r = indexedDB.open('family-finance-os'); r.onsuccess = () => { const q = r.result.transaction('vault').objectStore('vault').get('main'); q.onsuccess = () => ok(JSON.stringify(q.result) + JSON.stringify(localStorage)) } }))
    assert(raw.length > 5000); for (const w of ['Banque', 'SODECI', 'Tontine', 'Orange']) assert(!raw.includes(w))
  })
  await test('Deux onglets : écriture concurrente détectée, rien n’est écrasé', async () => {
    const q = await ctx.newPage(); watch(q); await q.goto(url); await q.getByLabel('Phrase secrète').fill(PASS); await q.getByRole('button', { name: 'Déverrouiller' }).click(); await q.locator('.top').waitFor()
    await add('Dépense payée'); await fill('Montant', '700'); await fill('Catégorie', 'cat-divers'); await fill('Intitulé', 'Onglet 1'); await send('Enregistrer')
    await q.locator('.add:visible').click(); await q.getByRole('button', { name: 'Dépense payée' }).click(); await q.locator('dialog [name=amount]').fill('800'); await q.locator('dialog [name=categoryId]').selectOption('cat-divers'); await q.locator('dialog [name=title]').fill('Onglet 2')
    await q.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await q.getByText('modifié dans un autre onglet').waitFor(); await q.getByRole('button', { name: 'Enregistrer', exact: true }).click(); await q.locator('dialog').waitFor({ state: 'detached' })
    await q.locator('.tabs button', { hasText: 'Menu' }).click(); await q.locator('dialog button', { hasText: 'Opérations' }).click(); assert.equal(await q.locator('.line', { hasText: 'Onglet' }).count(), 2); await q.close(); await p.reload(); await unlock()
  })
  let before, file = path.join(os.tmpdir(), 'ffos-test.ffos')
  await test('I. Sauvegarde exportée, chiffrée, restaurée à l’identique sur un appareil neuf', async () => {
    await tab('Accueil'); await tab('Réglages'); await p.getByRole('button', { name: 'Exporter', exact: true }).click(); await fill('Phrase secrète du fichier', FILE); await fill('Confirmer', FILE)
    const [d] = await Promise.all([p.waitForEvent('download'), dlg().getByRole('button', { name: 'Créer le fichier' }).click()]); await d.saveAs(file); assert(!fs.readFileSync(file, 'utf8').includes('SODECI'))
    await tab('Accueil'); before = await drawn(); await shot('5-accueil'); const [c2, p2] = await open(); const old = p; p = p2
    await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer' }).click(); await tab('Réglages')
    await p.getByRole('button', { name: 'Restaurer', exact: true }).click(); await dlg().getByLabel('Fichier (.ffos ou .dk)').setInputFiles(file); await fill('Phrase secrète', FILE); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByText('Sauvegarde du').waitFor(); await swap()
    await tab('Accueil'); const clean = (s) => s.replace(/Aucune sauvegarde exportée depuis cet appareil ›/, '').replace(/\s+/g, ' '); assert.equal(clean(await drawn()), clean(before)); p = old; await c2.close()
  })
  await test('Verrouillage automatique après inactivité', async () => { await ctx.clock.fastForward(11 * 60_000); await p.getByRole('button', { name: 'Déverrouiller' }).waitFor(); await unlock() })
  await test('Passage au Canada : heure de Montréal, catégories ajoutées, comptes intacts', async () => {
    await tab('Réglages'); await p.getByLabel('Contexte').selectOption('CA'); await p.getByText('Réglage enregistré').waitFor(); assert.equal(await p.getByLabel('Fuseau horaire').inputValue(), 'America/Toronto')
    assert.equal(await solde('Orange Money'), '35 000 FCFA'); await ctx.clock.setFixedTime(new Date('2027-01-01T01:30:00Z'))
    await p.reload(); await unlock(); await add('Dépense payée'); assert.equal(await dlg().locator('option', { hasText: 'Chauffage' }).count(), 1); assert.equal(await dlg().getByLabel('Date de la dépense').inputValue(), '2026-12-31'); await dlg().getByRole('button', { name: 'Fermer' }).click()
  })
  await test('J. Téléphone étroit (320 px) : aucun débordement, cibles tactiles suffisantes', async () => {
    await p.setViewportSize({ width: 320, height: 640 })
    for (const t of ['Mon mois', 'Accueil', 'Journal', 'Salaires', 'Charges', 'Budget', 'Comptes', 'projets', 'Bilan', 'Coût de la vie', 'Devises', 'Catégories', 'Réglages']) { await tab(t); const r = await p.evaluate(() => ({ w: document.documentElement.scrollWidth, small: [...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 40).map((b) => b.innerText) })); assert(r.w <= 320, `${t} déborde : ${r.w}px`); assert.deepEqual(r.small, [], t) }
    await add('Dépense payée'); assert(await dlg().evaluate((e) => e.scrollWidth <= e.clientWidth)); await p.keyboard.press('Escape'); await dlg().waitFor({ state: 'detached' })
  })
  await test('Rapprochement : écart tracé, solde aligné, dépenses inchangées', async () => {
    await tab('Bilan'); const spent = await drawn(); await tab('Comptes'); await p.locator('.line.account', { hasText: 'Orange Money' }).click(); await dlg().getByRole('button', { name: 'Rapprocher' }).click()
    await fill('Solde réel', '34500'); await dlg().getByLabel('Accepter cet écart').check(); await fill('Motif de l’ajustement', 'Frais de retrait oubliés'); await send('Enregistrer et ajuster'); assert.equal(await solde('Orange Money'), '34 500 FCFA'); await tab('Bilan'); assert.equal(await drawn(), spent)
  })
  await test('Journal : recherche, filtres et export CSV', async () => {
    await tab('Journal'); await p.locator('label', { hasText: 'Toutes les dates' }).click(); await p.getByLabel('Rechercher').fill('sodeci'); await has('2 opérations'); await p.getByLabel('Rechercher').fill('')
    await p.getByText('Filtres').click(); const main$ = p.locator('main'); const pick = async (l, v) => { await main$.getByLabel(l, { exact: true }).selectOption(v); const n = await p.locator('main .line').count(); await main$.getByRole('button', { name: 'Effacer' }).click(); return n }
    assert.equal(await pick('Type', 'Change'), 1); assert.equal(await pick('Statut', 'attendu'), 1); assert.equal(await pick('Personne', 'mem-2'), 1); assert.equal(await pick('Catégorie', 'cat-sante'), 1)
    const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exporter en CSV' }).click().then(() => answer('Exporter', 'en clair'))]); const csv = fs.readFileSync(await d.path(), 'utf8'); assert(csv.startsWith('\ufeffDate;Type;')); assert(csv.includes('SODECI 2')); assert.equal(csv.split('\r\n').length - 1, await p.locator('main .line').count())
  })
  await test('Copie automatique : retour à l’état d’avant restauration', async () => {
    await add('Dépense payée'); await fill('Montant', '99'); await fill('Catégorie', 'cat-divers'); await fill('Compte', await p.locator('dialog select[name=accountId] option', { hasText: 'Orange' }).getAttribute('value')); await send('Enregistrer'); assert.equal(await solde('Orange Money'), '34 401 FCFA')
    await tab('Réglages'); await p.getByRole('button', { name: 'Restaurer', exact: true }).click(); await dlg().getByLabel('Fichier (.ffos ou .dk)').setInputFiles(file); await fill('Phrase secrète', FILE); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByText('Sauvegarde du').waitFor(); await swap()
    assert.equal(await solde('Orange Money'), '35 000 FCFA'); await tab('Réglages'); await p.getByText('Copies automatiques (').click(); await p.locator('.line', { hasText: 'Avant restauration' }).first().click(); await fill('Phrase secrète', PASS); await dlg().getByRole('button', { name: 'Ouvrir la copie' }).click(); await dlg().getByRole('button', { name: 'Revenir à cette copie' }).waitFor(); await send('Revenir à cette copie')
    assert.equal(await solde('Orange Money'), '34 401 FCFA')
  })
  await test('Phrase secrète changée : l’ancienne ne fonctionne plus', async () => {
    const next = 'nouvelle phrase fictive'; await tab('Réglages'); await p.getByRole('button', { name: 'Phrase secrète' }).click(); await fill('Phrase actuelle', PASS); await fill('Nouvelle phrase', next); await fill('Confirmer', next); await send('Changer')
    await p.getByRole('button', { name: 'Verrouiller', exact: true }).click(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByRole('button', { name: 'Déverrouiller' }).click(); await p.getByText('Phrase secrète incorrecte').waitFor(); await unlock(next); assert.equal(await solde('Orange Money'), '34 401 FCFA')
  })
  await test('Reprise d’une vraie sauvegarde .dk de l’ancienne application', async () => {
    const [c3, p3] = await open(); p = p3
    await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer' }).click(); await p.getByRole('button', { name: /Reprendre une sauvegarde/ }).click(); await p.getByRole('button', { name: 'Restaurer', exact: true }).click()
    await dlg().getByLabel('Fichier (.ffos ou .dk)').setInputFiles(path.join(__dirname, '../fixtures/sauvegarde-v1-fictive.json')); await fill('Phrase secrète', 'sauvegarde-fictive'); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByRole('button', { name: 'Vérifier la reprise' }).click(); await dlg().getByText('totaux vérifiés').waitFor(); await shot('6-reprise'); await send('Remplacer par cette sauvegarde')
    assert.equal(await solde('Compte repris FCFA'), '422 500 FCFA'); assert.equal(await solde('Installation Canada'), '150 000 FCFA'); await c3.close()
  })
  /* Parcours de la refonte */
  part = 2
  const create = async () => { await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor(); await land() }
  let c4; [c4, p] = await open()
  await test('Mise en route : compte, salaires de Monsieur et Madame, charges habituelles, budget proposé', async () => {
    assert.equal(await p.title(), 'Douk Family'); await create(); await steps(0)
    await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); await fill('Solde d’ouverture', '300000'); await send('Enregistrer'); await steps(1)
    await p.getByRole('button', { name: /Régler les salaires/ }).click(); await dlg().locator('[name=amount-mem-1]').fill('620000'); await dlg().locator('[name=amount-mem-2]').fill('480000'); for (const m of ['mem-1', 'mem-2']) await dlg().locator(`[name=date-${m}]`).fill('2026-12-26'); await shot('7-salaires'); await send('Enregistrer')
    await p.getByRole('button', { name: /Régler les charges/ }).click(); await dlg().locator('[name=cat-electricite]').fill('30000'); await dlg().locator('[name=date-cat-electricite]').fill('2026-12-28'); await dlg().locator('[name=cat-menage]').fill('60000'); await dlg().locator('[name=cat-loisirs]').fill('25000'); await send('Enregistrer'); await steps(3)
    await reveal(); await p.getByRole('button', { name: /Établir le budget du mois/ }).click(); assert.equal(await dlg().getByLabel('Revenus prévus').inputValue().then(flat), '1 100 000'); await send('Accepter ce budget'); assert(!(await main()).includes('Mise en route')); await shot('8-accueil')
    assert.equal(await solde('Banque'), '300 000 FCFA')
  })
  await test('Salaires : encaisser celui de Monsieur, attendre celui de Madame, corriger puis supprimer', async () => {
    await tab('Salaires'); await has('Revenus attendus 1 100 000 FCFA'); await p.getByRole('button', { name: 'Encaisser le salaire de Monsieur' }).click(); await fill('Montant', '625000'); await send('Enregistrer')
    await has('Revenus encaissés 625 000 FCFA'); await has('Revenus attendus 480 000 FCFA'); assert.equal(await solde('Banque'), '925 000 FCFA')
    await tab('Salaires'); await p.locator('.bill .line', { hasText: 'Salaire Monsieur' }).click(); await fill('Montant', '620000'); await send('Enregistrer'); await has('Revenus encaissés 620 000 FCFA'); assert.equal(await solde('Banque'), '920 000 FCFA')
    await add('Revenu'); await fill('Montant', '5000'); await fill('Source', 'rev-2'); await fill('Intitulé', 'Prime test'); await send('Enregistrer'); await tab('Salaires'); await p.locator('.bill .line', { hasText: 'Prime test' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); await dlg().waitFor({ state: 'detached' }); assert.equal(await solde('Banque'), '920 000 FCFA')
  })
  await test('Saisie en série : raccourci de catégorie, « Enregistrer et continuer »', async () => {
    await add('Dépense payée'); await fill('Montant', '20000'); await dlg().locator('.chips button', { hasText: 'Marché' }).click(); assert.equal(await dlg().locator('[name=categoryId]').inputValue(), 'cat-marche'); await dlg().getByRole('button', { name: 'Enregistrer et continuer' }).click()
    await p.waitForFunction(() => document.querySelector('dialog [name=amount]').value === ''); await fill('Montant', '7000'); await dlg().locator('.chips button', { hasText: 'Imprévus' }).click(); await send('Enregistrer'); await tab('Journal'); await has('3 opérations'); assert.equal(await solde('Banque'), '893 000 FCFA')
  })
  await test('Graphiques : lecture des valeurs, changement de mois, opérations derrière une barre', async () => {
    await tab('Accueil'); const read = async (sel) => flat(await p.locator(sel).first().innerText())
    assert((await read('.chart.dark .readout')).includes('893 000 FCFA')); await p.locator('.chart.dark svg').focus(); for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowRight')
    // Fin de mois : 893 000 + 480 000 attendus − 30 000 d'électricité, identique à l'indicateur.
    assert.equal(await read('.chart.dark .readout'), '31/12/2026 · prévision 1 343 000 FCFA'); await has('Fin de mois estimée 1 343 000 FCFA')
    const month = p.locator('.chart .hit').last(); assert((await month.getAttribute('aria-label')).replace(/\s/g, ' ').includes('encaissé 620 000 FCFA, dépensé 27 000 FCFA')); await p.locator('.chart .hit').nth(4).click(); await p.locator('.date', { hasText: 'Novembre 2026' }).waitFor(); await p.locator('.date .now').click(); await p.locator('.date', { hasText: 'Décembre 2026' }).waitFor()
    await p.locator('.rank', { hasText: 'Alimentation' }).click(); await has('Payé en décembre 2026 · Alimentation'); await has('1 opération'); await p.locator('.chip').click(); await tab('Journal'); await has('3 opérations')
  })
  await test('Calendrier : échéance visible au bon jour, confirmée depuis le jour', async () => {
    await tab('Charges'); await p.getByRole('button', { name: 'Calendrier' }).click(); await p.locator('.calendar').getByRole('button', { name: /lundi 28 décembre : 1 échéance/ }).click(); await shot('9-calendrier'); await p.locator('.bill', { hasText: 'Électricité' }).getByRole('button', { name: 'Confirmer', exact: true }).click(); await send('Enregistrer'); await p.locator('.bill', { hasText: 'Payée' }).waitFor(); assert.equal(await solde('Banque'), '863 000 FCFA')
  })
  await test('Charge récurrente : modification puis suppression', async () => {
    await tab('Charges'); await p.getByRole('button', { name: 'Récurrentes' }).click(); await p.locator('.line', { hasText: 'Loisirs' }).click(); await fill('Montant prévu', '30000'); await send('Enregistrer'); await has('30 000 FCFA'); await p.locator('.line', { hasText: 'Loisirs' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); await dlg().waitFor({ state: 'detached' }); assert.equal(await p.locator('main .line', { hasText: 'Loisirs' }).count(), 0)
  })
  await test('Projet : création, versement, progression et simulation', async () => {
    await add('Projet d’épargne'); await fill('Nom', 'Installation Canada'); await fill('Objectif', '1000000'); await fill('Échéance', '2027-12'); await send('Enregistrer'); await tab('projets'); await p.getByRole('button', { name: 'Verser' }).click(); await fill('Montant', '100000'); await send('Enregistrer'); await has('10 %'); await has('75 000 FCFA par mois nécessaires')
    await p.getByRole('button', { name: 'Simuler' }).click(); await p.getByLabel(/Si nous versons/).fill('100000'); await has('Réaliste Septembre 2027 100 000 FCFA par mois, 9 mois Dans les temps'); await has('Défavorable Janvier 2028'); await shot('10-projet'); assert.equal(await solde('Banque'), '763 000 FCFA')
  })
  await test('Taux : sites XE, OANDA et Wise ouverts à part, source et date remplies, sens inverse refusé', async () => {
    await tab('Devises'); await p.getByRole('button', { name: '+ Taux' }).click()
    const links = dlg().locator('.ratesites a'); assert.deepEqual(await links.evaluateAll((l) => l.map((a) => [new URL(a.href).hostname, /CAD.*XOF/i.test(a.href), a.target, a.rel])), ['www.xe.com', 'www.oanda.com', 'wise.com'].map((h) => [h, true, '_blank', 'noopener noreferrer']))
    await p.context().route((u) => u.hostname !== 'localhost', (r) => r.fulfill({ contentType: 'text/html', body: 'site fictif' }))
    const [site] = await Promise.all([p.context().waitForEvent('page'), links.first().click()]); assert.equal(await site.evaluate(() => window.opener), null); await site.close()
    assert.equal(await dlg().getByLabel('Source').inputValue(), 'XE'); assert.equal(await dlg().getByLabel('Date du taux').inputValue(), await p.evaluate(() => new Date().toISOString().slice(0, 10)))
    await fill('1 dollar canadien', '0,00234'); await dlg().getByRole('button', { name: 'Enregistrer' }).click(); await dlg().getByText('dans l’autre sens').waitFor()
    await fill('1 dollar canadien', '1,00 CAD = 427,11578489 XOF'); await send('Enregistrer'); await has('1 $ CA = 427,115785 FCFA'); await has('XE')
    await p.locator('.line', { hasText: '427,115785' }).click(); await dlg().getByRole('button', { name: /Supprimer/ }).click(); await dlg().waitFor({ state: 'detached' })
  })
  await test('Devise d’affichage : totaux convertis avec un taux daté, opérations inchangées', async () => {
    await tab('Devises'); await p.getByRole('button', { name: '+ Taux' }).click(); await fill('1 dollar canadien', '400'); await fill('Source', 'Taux fictif'); await send('Enregistrer'); await p.locator('.money button', { hasText: '$ CA' }).click(); await p.getByText('Totaux affichés en $ CA').waitFor()
    await tab('Accueil'); await has('Trésorerie aujourd’hui 1 907,50 $ CA'); await has('1 $ CA = 400 FCFA (Taux fictif)'); await tab('Journal'); await has('20 000 FCFA'); await p.locator('.money button', { hasText: 'FCFA' }).click(); await tab('Accueil'); await has('Trésorerie aujourd’hui 763 000 FCFA')
  })
  await test('Fermeture complète puis réouverture : tout est conservé', async () => {
    await p.close(); p = await c4.newPage(); watch(p); await p.goto(url); await unlock(); await tab('Accueil'); await has('Trésorerie aujourd’hui 763 000 FCFA'); await tab('projets'); await has('Installation Canada')
  })
  await test('Hors connexion : l’application s’ouvre et enregistre', async () => {
    await p.evaluate(() => navigator.serviceWorker.ready); await c4.setOffline(true); await p.reload(); await unlock(); await add('Dépense payée'); await fill('Montant', '3000'); await fill('Catégorie', 'cat-divers'); await send('Enregistrer'); assert.equal(await solde('Banque'), '760 000 FCFA'); await c4.setOffline(false)
  })
  await test('Découverte : données fictives, aucune écriture sur l’appareil', async () => {
    const [c5, p5] = await open(); p = p5; await p.getByRole('button', { name: /Essayer avec un exemple/ }).click(); await p.locator('.top').waitFor(); await add('Dépense payée'); await fill('Montant', '1000'); await fill('Catégorie', 'cat-divers'); await send('Enregistrer'); await tab('Réglages'); await has('Indisponibles avec les données d’exemple')
    const stored = await p.evaluate(() => new Promise((ok) => { const r = indexedDB.open('family-finance-os'); r.onsuccess = () => { const q = r.result.transaction('vault').objectStore('vault').count(); q.onsuccess = () => ok(q.result) } })); assert.equal(stored, 0); await p.getByRole('button', { name: 'Quitter', exact: true }).click(); await onDevice(p); await p.getByText('Créer le budget du foyer').waitFor(); await c5.close()
  })
  await test('Ordinateur (1 360 px) : menu latéral, treize écrans, saisie et fichier ouvert sans site', async () => {
    const c6 = await browser.newContext({ viewport: { width: 1360, height: 860 } }); p = await c6.newPage(); watch(p); await p.goto('file://' + path.join(root, 'index.html')); await create()
    await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Caisse'); await fill('Solde d’ouverture', '10000'); await send('Enregistrer'); await add('Dépense payée'); await fill('Montant', '2500'); await fill('Catégorie', 'cat-divers'); await send('Enregistrer')
    for (const t of ['Mon mois', 'Accueil', 'Journal', 'Salaires', 'Charges', 'Budget', 'Comptes', 'projets', 'Bilan', 'Coût de la vie', 'Devises', 'Catégories', 'Réglages']) { await tab(t); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), t) }
    await p.reload(); await unlock(); assert.equal(await solde('Caisse'), '7 500 FCFA'); await c6.close()
  })
  /* « Mon mois » et graphique à explorer */
  part = 3; onMonth = true
  let c7; [c7, p] = await open()
  const review = () => p.locator('.dkreview'), keep = () => review().getByRole('button', { name: /^Enregistrer/ }).click(), D25 = '2026-12-25'
  const say = async (q) => { await p.getByLabel('Dépense ou question').fill(q); await p.locator('.dkai').getByRole('button', { name: 'Valider' }).click() }
  /** Intitulé, montant, date et poste proposés. */
  const seen = async () => { await review().waitFor(); return [await review().getByLabel('Intitulé').inputValue(), flat(await review().getByLabel('Montant en').inputValue()), await review().getByLabel('Date').inputValue(), await review().getByLabel('Poste').inputValue()] }
  const valid = () => p.locator('.savebar.now').getByRole('button', { name: 'Enregistrer' }).click()
  const saveNow = () => p.locator('.savebar.now').getByRole('button', { name: 'Enregistrer' }).click()
  const line = (n) => p.locator('.dkline', { hasText: n }).first(), toast = async (t) => { await p.locator('.toast', { hasText: t }).waitFor() }
  const hero = async () => flat(await p.locator('.dkhero').innerText())
  await test('Mon mois : préparation d’un foyer fictif', async () => {
    await create(); await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); await fill('Solde d’ouverture', '300000'); await fill('Date', '2026-10-01'); await send('Enregistrer')
    assert((await hero()).includes('À définir')); assert(!(await hero()).includes('−'))
    await p.getByRole('button', { name: /Régler les salaires/ }).click(); await dlg().locator('[name=amount-mem-1]').fill('600.000'); await dlg().locator('[name=date-mem-1]').fill('2026-12-02'); await send('Enregistrer')
    await tab('Budget'); await p.getByRole('button', { name: 'Préparer' }).click(); await fill('Revenus prévus', '600000'); await dlg().getByRole('button', { name: 'Retirer Santé' }).click(); for (const [c, l, n] of [['cat-electricite', 'Électricité', '35000'], ['cat-alimentation', 'Alimentation', '100000']]) { await fill('Ajouter un poste', c); await fill(l, n) } await send('Accepter ce budget')
    await add('Facture à payer'); await fill('Montant', '30000'); await fill('Catégorie', 'cat-electricite'); await fill('Intitulé', 'CIE décembre'); await send('Enregistrer'); await tab('Mon mois')
  })
  await test('Mon mois : cocher règle la facture ouverte, sans second débit, puis s’annule', async () => {
    await line('Électricité').getByRole('checkbox').first().click(); await toast('Électricité : 35 000 FCFA enregistrés'); assert.equal(await line('Électricité').getByRole('checkbox').first().getAttribute('aria-checked'), 'true')
    await tab('Charges'); assert(!(await main()).includes('30 000 FCFA En retard')); assert.equal(await p.locator('.bill', { hasText: 'CIE décembre' }).getByRole('button', { name: 'Payer', exact: true }).count(), 0); assert.equal(await solde('Banque'), '265 000 FCFA')
    await tab('Mon mois'); await line('Électricité').getByRole('checkbox').first().click(); await answer('Annuler la saisie', '35 000 FCFA pour Électricité'); await toast('saisie annulée'); assert.equal(await solde('Banque'), '300 000 FCFA'); await tab('Charges'); assert.equal(await p.locator('.bill', { hasText: 'CIE décembre' }).getByRole('button', { name: 'Payer', exact: true }).count(), 1); await tab('Mon mois')
  })
  await test('Mon mois : « 15.000 » vaut quinze mille, « 1500,75 » est refusé, la date se choisit', async () => {
    await line('Alimentation').locator('.dkname').click(); const f = p.locator('.dkedit'), box = p.getByLabel('Montant réel : Alimentation'); await box.fill('1500,75'); await valid(); await f.getByText('sans décimale').waitFor()
    await box.fill('15.000'); await f.locator('input[type=date]').fill('2026-12-10'); await valid(); await toast('Alimentation : 15 000 FCFA'); assert(flat(await line('Alimentation').innerText()).includes('85 000 FCFA')); await tab('Journal'); await has('10 décembre'); await tab('Mon mois')
  })
  await test('Case « Montant réel » : moins, plus, correction et annulation', async () => {
    const box = p.getByLabel('Montant réel : Électricité'), edit = p.locator('.dkedit'), before = await hero()
    await box.click(); await p.waitForFunction(() => document.activeElement?.selectionEnd > 0 || document.activeElement?.value === ''); await box.fill('31000'); await edit.getByText('4 000 FCFA de moins que prévu').waitFor(); assert(await edit.getByLabel('C’est tout pour ce mois').isChecked()); await shot('17-montant-reel'); await valid(); await toast('Électricité : 31 000 FCFA dépensés, poste terminé')
    let t = flat(await line('Électricité').innerText()); assert(t.includes('Terminé, 4 000 FCFA de moins que prévu'), t); assert.equal(await line('Électricité').getByRole('checkbox').first().getAttribute('aria-checked'), 'true'); assert.equal(flat(await box.inputValue()), '31 000')
    await tab('Charges'); assert.equal(await p.locator('.bill', { hasText: 'CIE décembre' }).getByRole('button', { name: 'Payer', exact: true }).count(), 0); await tab('Mon mois')
    await box.click(); await box.fill('38000'); await edit.getByText('3 000 FCFA de plus que prévu').waitFor(); await valid(); await toast('Électricité : 38 000 FCFA'); t = flat(await line('Électricité').innerText()); assert(t.includes('3 000 FCFA de plus que prévu'), t); assert(flat(await p.locator('#cocher').innerText()).includes('Au-delà du prévu : 3 000 FCFA'))
    await box.click(); await box.fill('0'); await valid(); await p.locator('.dkedit').waitFor({ state: 'detached' }); assert.equal(await hero(), before); await tab('Charges'); assert.equal(await p.locator('.bill', { hasText: 'CIE décembre' }).getByRole('button', { name: 'Payer', exact: true }).count(), 1); await tab('Mon mois')
  })
  await test('Salaire encaissé dans « Salaires », absent des cases ; solde et prévision exacts, filtres', async () => {
    assert.equal(await line('Monsieur').count(), 0); assert(!(await main()).includes('Virements nets')); await tab('Salaires'); await p.getByRole('button', { name: 'Encaisser le salaire de Monsieur' }).click(); await send('Enregistrer'); await tab('Mon mois'); const h = await hero(); assert(h.includes('585 000 FCFA') && h.includes('465 000 FCFA'), h)
    await p.locator('.dkpills button', { hasText: 'Terminés' }).click(); assert.equal(await p.locator('.dkline').count(), 0); await p.locator('.dkpills button', { hasText: 'À régler' }).click(); assert.equal(await p.locator('.dkline').count(), 2); await p.locator('.dkpills button', { hasText: 'Tout' }).click()
  })
  await test('Dépense non prévue : motif exigé, comptée une seule fois', async () => {
    await p.getByLabel('Dépense non prévue').check(); const f = p.locator('.dkextra form'); await f.getByLabel('Montant').fill('9 000'); await f.getByRole('button').click(); await f.getByText('Précisez le motif').waitFor(); await f.getByLabel('Motif').fill('Frigo'); await f.getByRole('button').dblclick(); await toast('Frigo : 9 000 FCFA'); await has('Dépenses non prévues : 9 000 FCFA'); assert((await hero()).includes('Dépensé · FCFA 24 000 FCFA'))
  })
  await test('Saisie rapide : lit, ajoute, demande le poste s’il ne le reconnaît pas', async () => {
    await say('combien il me reste en poche'); assert(flat(await p.locator('.dktip').first().innerText()).includes('576 000 FCFA'), flat(await p.locator('.dktip').first().innerText()))
    await say('2 poulets 8.000'); assert.deepEqual(await seen(), ['2 poulets', '8 000', D25, 'cat-alimentation']); await keep(); await toast('Alimentation : 8 000 FCFA')
    await say('truc 5000'); assert.equal((await seen())[3], ''); await keep(); await review().getByText('Choisissez le poste').waitFor(); await review().getByRole('button', { name: 'Annuler' }).click(); await say('blabla'); assert(flat(await p.locator('.dktip').first().innerText()).includes('Essayez'))
  })
  await test('Notes du mois : enregistrées, propres à chaque mois, conservées après réouverture', async () => {
    await p.getByText('Notes du mois').click(); await p.locator('.dknote textarea').fill('Reçu à demander'); await p.locator('.dknote').getByRole('button', { name: 'Enregistrer' }).click(); await toast('Notes enregistrées'); await p.getByRole('button', { name: 'Mois suivant' }).click(); await p.getByText('Ajouter une note').waitFor()
    assert(await p.locator('.dkcheck').first().isDisabled()); await p.locator('.date .now').click(); await p.reload(); await unlock(); await p.getByText('Notes du mois').click(); assert.equal(await p.locator('.dknote textarea').inputValue(), 'Reçu à demander')
  })
  await test('Mois sans budget : aucune prévision inventée', async () => { await p.getByRole('button', { name: 'Mois précédent' }).click(); const h = await hero(); assert(h.includes('À définir') && h.includes('Aucun budget'), h); await p.locator('.date .now').click() })
  await test('Graphique : bulle de lecture, clavier, choix d’un mois, période', async () => {
    const hits = p.locator('.explorer .hit'); assert.equal(await hits.count(), 6); await hits.nth(5).hover(); assert(flat(await p.locator('.tip').innerText()).includes('Encaissé 600 000 FCFA')); await shot('11-graphique')
    await p.locator('.explorer h2').click(); await hits.nth(5).focus(); await p.keyboard.press('ArrowLeft'); await p.locator('.tip', { hasText: 'Novembre 2026' }).waitFor(); await p.keyboard.press('Enter'); await p.locator('.date', { hasText: 'Novembre 2026' }).waitFor(); await p.locator('.date .now').click()
    await p.getByRole('button', { name: '12 mois' }).click(); assert.equal(await p.locator('.explorer .hit').count(), 12); await p.getByRole('button', { name: 'Voir le tableau' }).click(); assert(flat(await p.locator('.explorer tbody tr').last().innerText()).includes('600 000 FCFA 32 000 FCFA 568 000 FCFA')); await p.getByRole('button', { name: 'Voir le graphique' }).click()
  })
  await test('Graphique : d’un poste à son évolution, puis à ses opérations ; rythme du mois', async () => {
    await p.locator('.split button', { hasText: 'Alimentation' }).click(); assert.equal(await p.getByLabel('Poste suivi').inputValue(), 'cat-alimentation'); assert(flat(await p.locator('.facts').innerText()).includes('100 000 FCFA Reste 77 000 FCFA'))
    await p.getByRole('button', { name: 'Rythme' }).click(); assert(flat(await p.locator('.facts').innerText()).includes('Dépensé au 25/12 32 000 FCFA')); await p.locator('.explorer svg[role=img]').focus(); for (let i = 0; i < 16; i++) await p.keyboard.press('ArrowLeft'); assert(flat(await p.locator('.tip').innerText()).includes('09/12/2026 Cumul 0 FCFA'))
    await p.getByRole('button', { name: 'Par poste' }).click(); await p.locator('.facts').getByRole('button', { name: 'Voir les opérations' }).click(); await has('Payé en décembre 2026 · Alimentation'); await has('2 opérations'); await c7.close()
  })
  /* Recommandations traitées en 3.2 */
  part = 4
  let c8; [c8, p] = await open()
  const amount = () => dlg().getByLabel('Montant').first()
  await test('Milliers séparés à la frappe, curseur en place, effacement naturel', async () => {
    await create(); await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); const o = dlg().getByLabel('Solde d’ouverture'); await o.pressSequentially('1500000'); assert.equal(flat(await o.inputValue()), '1 500 000')
    await o.press('Home'); await o.press('ArrowRight'); await p.keyboard.type('2'); assert.equal(flat(await o.inputValue()), '12 500 000'); await p.keyboard.type('3'); assert.equal(flat(await o.inputValue()), '123 500 000'); await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace'); assert.equal(flat(await o.inputValue()), '1 500 000')
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('Backspace'); assert.equal(flat(await o.inputValue()), '500 000'); await o.fill('1500000'); await fill('Date', '2026-10-01'); await send('Enregistrer'); assert.equal(await solde('Banque'), '1 500 000 FCFA')
    await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', 'Canada'); await fill('Devise', 'CAD'); await fill('Solde d’ouverture', '2000,50'); await fill('Date', '2026-10-01'); await send('Enregistrer'); assert.equal(await solde('Canada'), '2 000,50 $ CA')
  })
  await test('Fermer une saisie commencée : question intégrée, saisie gardée si on renonce', async () => {
    await add('Dépense payée'); await amount().fill('700'); await dlg().getByRole('button', { name: 'Fermer' }).click(); await p.waitForTimeout(250); assert((await p.locator('dialog.ask').boundingBox()).height < 260); await shot('12-question'); await answer('Annuler', 'Fermer sans enregistrer'); assert.equal(await amount().inputValue(), '700')
    await p.keyboard.press('Escape'); await p.locator('dialog.ask').waitFor(); await p.keyboard.press('Escape'); await p.locator('dialog.ask').waitFor({ state: 'detached' }); assert.equal(await amount().inputValue(), '700'); await dlg().getByRole('button', { name: 'Fermer' }).click(); await answer('Fermer'); assert.equal(await dlg().count(), 0)
  })
  await test('Facture en dollars payée depuis le compte FCFA : dépenses et trésorerie bougent du même montant', async () => {
    await tab('Devises'); await p.getByRole('button', { name: '+ Taux' }).click(); await fill('1 dollar canadien', '400'); await fill('Source', 'Taux fictif'); await send('Enregistrer')
    await add('Dépense payée'); await mode('\\$ CA'); await amount().fill('100'); await fill('Catégorie', 'cat-divers'); await fill('Intitulé', 'Achat en ligne'); await fill('Compte', await p.locator('dialog select[name=accountId] option', { hasText: 'Banque' }).getAttribute('value')); await fill('Montant débité du compte', '43500'); await send('Enregistrer')
    assert.equal(await solde('Banque'), '1 456 500 FCFA'); await tab('Bilan'); await has('Divers 43 500 FCFA')
  })
  await test('Mon mois : liste avant les graphiques, montants de l’autre devise signalés', async () => {
    await tab('Mon mois'); const y = await p.evaluate(() => ['#cocher', '#saisie', '#graphique'].map((s) => document.querySelector(s).getBoundingClientRect().top)); assert(y[0] < y[1] && y[1] < y[2], String(y))
    await has('Aussi en $ CA : 100,00 $ CA de dépenses'); await p.locator('.note.other').getByRole('button', { name: 'Voir en $ CA' }).click(); await toast('Totaux affichés en $ CA'); assert((await hero()).includes('Dépensé · $ CA 100,00 $ CA')); await p.locator('.money button', { hasText: 'FCFA' }).click(); await toast('en FCFA'); await shot('13-mois')
  })
  await test('Mon mois : changer de mois avec une ligne ouverte ne garde pas l’ancienne date', async () => {
    await tab('Budget'); await p.getByRole('button', { name: 'Préparer' }).click(); await fill('Ajouter un poste', 'cat-alimentation'); await fill('Alimentation', '100000'); await send('Accepter ce budget'); await tab('Mon mois')
    await line('Alimentation').locator('.dkname').click(); await p.locator('.dkedit').waitFor(); await p.getByRole('button', { name: 'Mois précédent' }).click(); assert.equal(await p.locator('.dkedit').count(), 0)
    await say('courses 2000'); await keep(); await toast('Alimentation : 2 000 FCFA'); await tab('Journal'); await has('30 novembre'); await p.locator('.date .now').click(); await tab('Mon mois')
  })
  await test('Saisie rapide : « Pharmacie doliprane 5000 » garde doliprane, puis s’annule depuis le message', async () => {
    await say('Pharmacie doliprane 5000'); await keep(); await toast('Pharmacie : 5 000 FCFA'); await tab('Journal'); await has('Pharmacie doliprane')
    await p.locator('.toast').getByRole('button', { name: 'Annuler' }).click(); await toast('saisie annulée'); assert(!(await main()).includes('doliprane'))
  })
  await test('Remboursement : la dépense baisse, aucun revenu, plafond respecté, puis retrait', async () => {
    await add('Dépense payée'); await amount().fill('50000'); await fill('Catégorie', 'cat-sante'); await fill('Intitulé', 'Clinique'); await fill('Compte', await p.locator('dialog select[name=accountId] option', { hasText: 'Banque' }).getAttribute('value')); await send('Enregistrer'); const before = await solde('Banque')
    await tab('Journal'); await p.locator('.line', { hasText: 'Clinique' }).click(); await dlg().getByRole('button', { name: 'Ajouter un remboursement' }).click(); await fill('Montant remboursé', '60000'); await dlg().getByRole('button', { name: 'Confirmer' }).click(); await dlg().getByText('dépassent ce qui a été payé').waitFor(); await fill('Montant remboursé', '35000'); await shot('14-remboursement'); await send('Confirmer')
    await has('remboursé 35 000 FCFA'); assert.equal(Number((await solde('Banque')).replace(/\D/g, '')) - Number(before.replace(/\D/g, '')), 35000); await tab('Bilan'); await has('Santé 15 000 FCFA'); await tab('Accueil'); await has('Revenus encaissés 0 FCFA')
    await tab('Journal'); await p.locator('.line', { hasText: 'Clinique' }).click(); await fill('Intitulé', 'Clinique A'); await send('Enregistrer'); await has('remboursé 35 000 FCFA'); await p.locator('.line', { hasText: 'Clinique A' }).click(); await dlg().getByText('Coût réel').waitFor(); await dlg().locator('.line', { hasText: '35 000' }).click(); await dlg().getByRole('button', { name: 'Retirer ce remboursement' }).click(); await answer('Retirer'); await dlg().waitFor({ state: 'detached' }); assert.equal(await solde('Banque'), before)
  })
  await test('Budget créé par erreur : supprimé, annulé, supprimé, puis recréé', async () => {
    await tab('Budget'); await p.getByRole('button', { name: 'Budget $ CA' }).click(); await p.getByRole('button', { name: 'Mois suivant' }).click(); await p.getByRole('button', { name: 'Préparer' }).click(); await fill('Ajouter un poste', 'cat-divers'); await fill('Divers', '80'); await send('Accepter ce budget'); await has('80,00 $ CA')
    const drop = async () => { await p.getByRole('button', { name: 'Réviser' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); await dlg().waitFor({ state: 'detached' }); await has('Aucun budget') }
    await drop(); await p.locator('.toast').getByRole('button', { name: 'Annuler' }).click(); await toast('Fiche restaurée'); await has('80,00 $ CA'); await drop(); await p.getByRole('button', { name: 'Préparer' }).click(); await send('Accepter ce budget'); assert(!(await main()).includes('Aucun budget')); await p.locator('.date .now').click()
  })
  await test('Bilan : le poste suivi part de la catégorie la plus utilisée', async () => { await tab('Bilan'); assert.notEqual(await p.getByLabel('Catégorie').inputValue(), 'cat-eau') })
  await test('Graphique : mois choisi et mois survolé se distinguent', async () => {
    await tab('Mon mois'); const hits = p.locator('.explorer .hit'); await hits.nth(2).scrollIntoViewIfNeeded(); await hits.nth(2).hover(); const look = (i) => hits.nth(i).locator('.zone').evaluate((e) => { const s = getComputedStyle(e); return [s.fill, s.stroke] }); const a = await look(2), b = await look(5); assert(a[0] !== b[0] && a[1] !== b[1], a + ' / ' + b); await shot('15-survol')
  })
  await test('Réglages : nombre enregistré par son bouton, état visible, hors limites refusé', async () => {
    await tab('Réglages'); const f = p.locator('form.number', { hasText: 'Verrouiller' }); await f.locator('input').fill('99'); await f.getByText('entre 1 et 60').waitFor(); assert(await f.getByRole('button').isDisabled()); await f.locator('input').fill('7'); await f.getByText('Pas encore enregistré').waitFor(); await shot('16-reglage'); await f.getByRole('button', { name: 'Enregistrer' }).click(); await toast('Réglage enregistré'); assert.equal(await f.getByText('Pas encore enregistré').count(), 0); await has('Taille du budget')
  })
  await test('Verrouillage en arrière-plan : désactivé par défaut, immédiat une fois choisi, sauf vers un site de taux', async () => {
    const hide = (h) => p.evaluate((x) => { Object.defineProperty(document, 'hidden', { value: x, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }, h)
    await hide(true); await hide(false); await p.locator('.top').waitFor(); await p.getByLabel('Verrouiller dès que je quitte').click(); await toast('Réglage enregistré')
    await c8.route((u) => u.hostname !== 'localhost', (r) => r.fulfill({ contentType: 'text/html', body: 'site fictif' })); await tab('Devises'); const [site] = await Promise.all([c8.waitForEvent('page'), p.locator('.ratesites a').first().click()]); await hide(true); await site.close(); await hide(false); await p.locator('.top').waitFor()
    await c8.clock.fastForward(5000); await hide(true); await hide(false); await unlock(); assert.equal(await p.locator('.top').count(), 1); await c8.close()
  })
  await test('Page déposée sans sw.js : aucune erreur, même si l’hébergeur répond par une page HTML', async () => {
    const lone = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(fs.readFileSync(path.join(root, 'index.html'))) }).listen(0), c9 = await browser.newContext(), q = await c9.newPage(); watch(q); await q.goto(`http://localhost:${lone.address().port}/`); await q.waitForTimeout(600); assert.equal(await q.evaluate(() => navigator.serviceWorker.getRegistrations().then((l) => l.length)), 0); await c9.close(); lone.close()
  })
  /* Version 4.0 */
  part = 5
  const VOICE = () => { window.SpeechRecognition = class { start() { window.dictee = (window.dictee ?? 0) + 1; setTimeout(() => { this.onresult({ results: [{ isFinal: true, 0: { transcript: 'taxi deux mille cinq cents' } }] }); this.onend() }, 150) } stop() {} abort() { this.onend?.() } } }
  let c10; [c10, p] = await open(); await c10.addInitScript(VOICE); await p.reload(); await onDevice(p)
  await test('Deux dépenses en une phrase : chacune relue, doublon signalé, annulation', async () => {
    await create(); await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); await fill('Solde d’ouverture', '900000'); await fill('Date', '2026-10-01'); await send('Enregistrer'); await tab('Mon mois')
    await say('Taxi 2 500 et courses 15 000 hier'); await p.getByText('À vérifier : 2 dépenses').waitFor(); assert.equal((await seen())[0], 'Taxi'); await keep(); await toast('Transport : 2 500 FCFA'); await p.getByText('À vérifier avant').waitFor(); assert.deepEqual(await seen(), ['Courses', '15 000', '2026-12-24', 'cat-alimentation']); await shot('15-verifier'); await keep(); await toast('Alimentation : 15 000 FCFA'); assert((await hero()).includes('17 500 FCFA'))
    await say('courses 15 000 hier'); await keep(); await answer('Annuler', 'dépense identique'); await review().getByRole('button', { name: 'Annuler' }).click(); assert((await hero()).includes('17 500 FCFA'))
  })
  await test('Dictée : accord demandé une seule fois, texte relu avant d’être enregistré', async () => {
    const mic = p.getByRole('button', { name: 'Dicter' }); await mic.click(); await answer('Annuler', 'son propre service'); assert.equal(await p.evaluate(() => window.dictee ?? 0), 0)
    await mic.click(); await answer('Autoriser'); assert.deepEqual(await seen(), ['Taxi', '2 500', D25, 'cat-transport']); await review().getByRole('button', { name: 'Annuler' }).click(); await mic.click(); await review().waitFor(); assert.equal(await p.locator('dialog.ask').count(), 0); await review().getByRole('button', { name: 'Annuler' }).click()
  })
  await test('Reçu photographié : lu sur l’appareil, rangé seul, réparti, corrigé ou annulé ; le doute attend', async () => {
    const out = []; p.on('request', (q) => !q.url().startsWith(url) && !/^(blob|data):/.test(q.url()) && out.push(q.url()))
    const photo = (rows) => p.evaluate((rows) => { const c = document.createElement('canvas'); c.width = 760; c.height = 90 + rows.length * 52; const x = c.getContext('2d'); x.fillStyle = '#f4f1ea'; x.fillRect(0, 0, 760, c.height); x.fillStyle = '#222'; x.font = '28px monospace'; x.rotate(0.012); rows.forEach((t, i) => x.fillText(t, 50, 70 + i * 52)); return c.toDataURL('image/png').split(',')[1] }, rows)
    const give = async (rows) => p.getByLabel('Choisir la photo d’un reçu').setInputFiles({ name: 'recu.png', mimeType: 'image/png', buffer: Buffer.from(await photo(rows), 'base64') })
    const PHARMA = ['PHARMACIE DU JARDIN', 'Abidjan', 'Ticket 004512', '20/12/2026 18:42', '', 'SIROP TOUX           3 400', 'PARACETAMOL          1 250', 'TOTAL A PAYER  4 650 FCFA', 'ESPECES             10 000', 'MONNAIE RENDUE       5 350'], kept = p.locator('.dkkept')
    // Rangement automatique, puis correction : la dépense est remplacée, pas ajoutée.
    await give(PHARMA); await kept.waitFor({ timeout: 30000 }); assert(flat(await kept.innerText()).includes('Pharmacie : 4 650 FCFA Pharmacie du jardin · 20/12/2026'), flat(await kept.innerText())); await shot('16-recu'); assert((await hero()).includes('Dépensé · FCFA 22 150 FCFA'), await hero())
    await kept.getByRole('button', { name: 'Corriger' }).click(); assert.deepEqual(await seen(), ['Pharmacie du jardin', '4 650', '2026-12-20', 'cat-pharmacie']); await review().getByLabel('Montant en').fill('4600'); await keep(); await toast('Pharmacie : 4 600 FCFA corrigés'); assert((await hero()).includes('Dépensé · FCFA 22 100 FCFA')); assert.equal(await p.locator('.dkphoto').count(), 0)
    // Le même reçu une seconde fois, puis un poste inconnu : rien n'est enregistré seul.
    await p.getByText('Poste non reconnu').waitFor({ state: 'detached' }); await give(['ETS ZOGBO ET FILS', '21/12/2026', 'TOTAL A PAYER  5 000 FCFA']); await review().waitFor({ timeout: 30000 }); assert(flat(await review().innerText()).includes('Non enregistré seul')); await review().getByRole('button', { name: 'Annuler' }).click(); assert((await hero()).includes('Dépensé · FCFA 22 100 FCFA'))
    // Ticket mélangé : deux postes, chacun annulable.
    await give(['SUPERETTE LES PALMIERS', '22/12/2026', '', 'RIZ PARFUME          4 750', 'POULET               9 950', 'DOLIPRANE            1 200', 'TOTAL A PAYER 15 900 FCFA', 'ESPECES             20 000', 'MONNAIE RENDUE       4 100']); await kept.waitFor({ timeout: 30000 }); let t = flat(await kept.innerText()); assert(t.includes('Alimentation : 14 700 FCFA') && t.includes('Pharmacie : 1 200 FCFA'), t); await shot('16-reparti')
    await kept.getByRole('button', { name: 'Annuler' }).last().click(); await answer('Annuler la saisie', '1 200 FCFA pour Pharmacie'); await toast('saisie annulée'); assert((await hero()).includes('Dépensé · FCFA 36 800 FCFA'), await hero()); await kept.getByRole('button', { name: 'C’est bon' }).click(); assert.equal(await p.locator('.dkphoto').count(), 0)
    // Case décochée : tout attend une validation, et le choix est gardé.
    await p.getByLabel('Ranger seuls les reçus bien lus').uncheck(); await give(PHARMA); await review().waitFor({ timeout: 30000 }); assert.deepEqual(await seen(), ['Pharmacie du jardin', '4 650', '2026-12-20', 'cat-pharmacie']); await keep(); await toast('Pharmacie : 4 650 FCFA'); assert.equal(await p.evaluate(() => localStorage.getItem('douk-choix-recus')), 'manuel'); await p.getByLabel('Ranger seuls les reçus bien lus').check(); assert.deepEqual(out, [])
    await p.getByLabel('Choisir la photo d’un reçu').setInputFiles({ name: 'texte.png', mimeType: 'image/png', buffer: Buffer.from('ceci n’est pas une image') }); await p.getByText('n’est pas une image lisible').waitFor()
  })
  await test('Question complexe : dossier relu avant copie, sans intitulé ni compte ; question ajoutée seulement sur demande', async () => {
    await say('Vaut-il mieux acheter une maison ou louer à Montréal avec un prêt ?'); await p.getByRole('button', { name: "Préparer un dossier anonyme" }).click(); let t = await dlg().getByLabel('Texte exact').inputValue(); assert(!/Vaut-il mieux|Banque|jardin/i.test(t), t); await dlg().getByLabel(/Ajouter ma question/).check(); t = await dlg().getByLabel('Texte exact').inputValue(); assert(t.includes('Vaut-il mieux'), t); await dlg().getByRole('button', { name: 'Fermer' }).click()
  })
  await test('Coach : conseil traité, conservé après réouverture ; prévision affichée', async () => {
    const show = async () => { if (!await p.locator('.dkforecast').isVisible()) await p.locator('.dkcoach summary').first().click() }; await show()
    const list = p.locator('.dkcoach ol > li'), n = await list.count(); assert(n > 0); const title = await list.first().locator('b').innerText(); await list.first().getByRole('button', { name: /^C’est fait/ }).click(); await toast('Conseil traité'); assert(!(await p.locator('.dkcoach ol, .dkcoach .empty').first().innerText()).includes(title))
    await p.reload(); await unlock(); assert(!(await p.locator('.dkcoach').innerText()).includes(title)); await show(); await p.locator('.dkforecast').waitFor()
  })
  await test('Coût de la vie : Canada et Côte d’Ivoire, sources liées, aucun taux inventé', async () => {
    await tab('Coût de la vie'); await has('Aucun taux'); await p.getByRole('button', { name: 'Canada', exact: true }).click(); await has('Logement abordable'); assert(await p.locator('.cite a[href^="https://www150.statcan.gc.ca"]').count() >= 2); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await shot('17-vie'); await c10.close()
  })
  /* Version 4.1 */
  part = 6
  let c11; [c11, p] = await open()
  await test('Premier budget : la Santé est proposée à 65 000, modifiable et comptée', async () => {
    await create(); await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); await fill('Solde d’ouverture', '900000'); await fill('Date', '2026-10-01'); await send('Enregistrer'); await tab('Comptes')
    await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', 'Caisse'); await fill('Type', 'especes'); await fill('Solde d’ouverture', '50000'); await fill('Date', '2026-10-01'); await send('Enregistrer')
    await tab('Budget'); await p.getByRole('button', { name: 'Préparer' }).click(); assert.equal(flat(await dlg().getByLabel('Santé (FCFA)').inputValue()), '65 000'); await shot('18-sante'); await fill('Ajouter un poste', 'cat-alimentation'); await fill('Alimentation', '100000'); await send('Accepter ce budget')
    await tab('Mon mois'); assert(flat(await line('Santé').innerText()).includes('65 000 FCFA')); assert((await hero()).includes('Budget 165 000 FCFA'))
  })
  await test('Tout ce qui est modifié se retrouve après fermeture : budget, charge, catégorie, personne, compte, réglage, note, affichage', async () => {
    await tab('Budget'); await p.getByRole('button', { name: 'Réviser' }).click(); await fill('Santé', '80000'); await fill('Motif du changement', 'Soins en plus'); await send('Réviser')
    await tab('Mon mois'); await p.getByLabel('Compte utilisé').selectOption({ label: 'Caisse' }); await say('taxi 2500'); await keep(); await toast('sur Caisse'); await p.getByRole('button', { name: 'Par poste' }).click(); await p.getByRole('button', { name: '12 mois' }).click(); await p.getByText('Notes du mois').click(); await p.locator('.dknote textarea').fill('Vaccins en janvier'); await p.locator('.dknote').getByRole('button', { name: 'Enregistrer' }).click(); await toast('Notes enregistrées')
    await tab('Catégories'); await p.locator('main .line', { hasText: 'Loisirs' }).first().click(); await fill('Nom', 'Sorties'); await send('Enregistrer')
    await tab('Réglages'); await p.locator('main .line', { hasText: 'Monsieur' }).click(); await fill('Nom', 'Koffi'); await send('Enregistrer')
    await tab('Comptes'); await p.locator('.line.account', { hasText: 'Banque' }).click(); await dlg().getByRole('button', { name: 'Modifier' }).click(); await fill('Nom du compte', 'Banque du foyer'); await send('Enregistrer')
    const pages = c11.pages(); assert.equal(pages.length, 1); await p.close(); p = await c11.newPage(); watch(p); await p.goto(url); await onDevice(p); await unlock()
    assert(flat(await line('Santé').innerText()).includes('80 000 FCFA')); assert.equal(await p.getByLabel('Compte utilisé').evaluate((e) => e.selectedOptions[0].text), 'Caisse'); assert.equal(await p.getByRole('button', { name: 'Par poste' }).getAttribute('aria-pressed'), 'true'); assert.equal(await p.getByRole('button', { name: '12 mois' }).getAttribute('aria-pressed'), 'true')
    await p.getByText('Notes du mois').click(); assert.equal(await p.locator('.dknote textarea').inputValue(), 'Vaccins en janvier'); await tab('Catégories'); await has('Sorties'); await tab('Réglages'); await has('Koffi'); assert.equal(await solde('Banque du foyer'), '900 000 FCFA')
  })
  await test('Graphique « Rythme » : mois à venir, tableau puis graphique, sans écran vide', async () => {
    await tab('Mon mois'); await p.getByRole('button', { name: 'Rythme' }).click(); await p.locator('.explorer svg[role=img]').waitFor(); await p.getByRole('button', { name: 'Mois suivant' }).click(); await p.getByText('Ce mois n’a pas commencé').waitFor(); await p.reload(); await onDevice(p).catch(() => {}); await unlock()
    await p.getByRole('button', { name: 'Voir le tableau' }).click(); await p.locator('.explorer tbody tr').first().waitFor(); await p.getByRole('button', { name: 'Voir le graphique' }).click(); await p.locator('.explorer svg[role=img]').waitFor()
  })
  await test('Mois suivant déjà préparé : la modification s’y reporte ; Santé retirée, elle ne revient pas', async () => {
    await tab('Budget'); await p.getByRole('button', { name: 'Mois suivant' }).click(); await p.getByRole('button', { name: 'Préparer' }).click(); assert.equal(flat(await dlg().getByLabel('Santé (FCFA)').inputValue()), '80 000'); await send('Accepter ce budget'); await p.getByRole('button', { name: 'Mois précédent' }).click()
    await p.getByRole('button', { name: 'Réviser' }).click(); await dlg().getByLabel(/mois suivants déjà préparés/).waitFor(); await fill('Santé', '70000'); await fill('Motif du changement', 'Soins en moins'); await send('Réviser'); await p.getByRole('button', { name: 'Mois suivant' }).click(); await has('Santé 0 FCFA / 70 000 FCFA')
    await p.getByRole('button', { name: 'Mois précédent' }).click(); await p.getByRole('button', { name: 'Réviser' }).click(); await dlg().getByRole('button', { name: 'Retirer Santé' }).click(); await fill('Motif du changement', 'Poste retiré'); await send('Réviser'); await p.reload(); await onDevice(p).catch(() => {}); await unlock(); await p.waitForTimeout(500); assert(!(await main()).includes('Santé'), await main()); await c11.close()
  })
  // OLD : page construite de la version 4.0, pour vérifier la reprise d'un budget existant.
  if (process.env.OLD) await test('Budget créé avec la version précédente : Santé ajoutée une seule fois, avec un message', async () => {
    const c = await browser.newContext(); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') }); let old = true
    await c.route(url, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: fs.readFileSync(old ? process.env.OLD : path.join(root, 'index.html')) })); p = await c.newPage(); watch(p); await p.goto(url); await onDevice(p); await create()
    await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); await fill('Solde d’ouverture', '900000'); await fill('Date', '2026-10-01'); await send('Enregistrer'); await tab('Budget'); await p.getByRole('button', { name: 'Préparer' }).click(); await fill('Ajouter un poste', 'cat-alimentation'); await fill('Alimentation', '100000'); await send('Accepter ce budget')
    old = false; await p.reload(); await onDevice(p); await unlock(); await p.locator('.demo.notes', { hasText: '65 000 FCFA par mois' }).waitFor(); assert((await hero()).includes('Budget 165 000 FCFA')); await tab('Salaires'); await has('Monsieur DOUKOURE'); await has('Madame DOUKOURE'); await tab('Mon mois'); await p.reload(); await onDevice(p); await unlock(); await p.waitForTimeout(400); assert.equal(await p.locator('.demo.notes').count(), 0); assert((await hero()).includes('Budget 165 000 FCFA')); await c.close()
  })
  await test('Découverte : la perte est annoncée, un vrai budget reprend mes changements sans rien de fictif', async () => {
    let c; [c, p] = await open(); await p.getByRole('button', { name: /Essayer avec un exemple/ }).click(); await p.locator('.demo', { hasText: 'Rien n’est conservé' }).waitFor(); await tab('Mon mois'); assert(flat(await line('Santé').innerText()).includes('payés')); await tab('Budget'); await p.getByRole('button', { name: 'Réviser' }).click(); await fill('Santé', '75000'); await fill('Motif du changement', 'Soins en plus'); await send('Réviser')
    await p.getByRole('button', { name: 'Créer mon budget' }).click(); await answer('Créer mon budget', 'fictifs'); await onDevice(p); await p.getByText('seront reprises').waitFor(); await create(); await tab('Budget'); await has('Santé 0 FCFA / 75 000 FCFA'); assert(!(await main()).includes('Loyer')); await tab('Comptes'); await has('Aucun compte'); await p.reload(); await onDevice(p); await unlock(); await tab('Budget'); await has('75 000 FCFA'); await c.close()
  })
  /* Version 4.2 : constats de l'audit */
  part = 7
  let c12; [c12, p] = await open()
  const spend = async (n, t) => { await add('Dépense payée'); await fill('Montant', n); await fill('Catégorie', 'cat-divers'); await fill('Intitulé', t) }
  await test('Place insuffisante : rien n’est enregistré, la saisie reste, un nouvel essai réussit', async () => {
    await create(); await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); await fill('Solde d’ouverture', '900000'); await fill('Date', '2026-10-01'); await send('Enregistrer')
    await p.evaluate(() => { window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function () { throw new DOMException('plein', 'QuotaExceededError') } }); await spend('5000', 'Marché'); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg().getByText('Espace insuffisant. Rien n’a été enregistré.').waitFor(); assert.equal(await dlg().getByLabel('Intitulé').inputValue(), 'Marché')
    await p.evaluate(() => { IDBObjectStore.prototype.put = window.__put }); await send('Enregistrer'); assert.equal(await solde('Banque'), '895 000 FCFA')
  })
  await test('Nouveau tarif : les échéances passées gardent l’ancien montant', async () => {
    await tab('Charges'); await p.getByRole('button', { name: 'Récurrentes' }).click(); await p.getByRole('button', { name: 'Charge', exact: true }).click(); await fill('Catégorie', 'cat-menage'); await fill('Montant prévu', '60000'); await fill('Première échéance', '2026-11-28'); await send('Enregistrer')
    await p.locator('main .line', { hasText: 'Aide' }).click(); assert.equal(await dlg().getByLabel('Nouveau montant à partir du').count(), 0); await fill('Montant prévu', '75000'); assert.equal(await dlg().getByLabel('Nouveau montant à partir du').inputValue(), '2026-12-01'); await send('Enregistrer')
    await p.getByRole('button', { name: 'Liste' }).click(); const t = await main(); assert(t.includes('60 000 FCFA') && t.includes('75 000 FCFA') && t.includes('135 000 FCFA'), t); await p.getByRole('button', { name: 'Mois précédent' }).click(); await has('Total dû et prévu 60 000 FCFA')
  })
  await test('Mois clos : reste dû à la clôture et reste à ce jour', async () => {
    await p.getByRole('button', { name: 'Mois suivant' }).click(); await add('Facture à payer'); await fill('Montant', '50000'); await fill('Catégorie', 'cat-sante'); await fill('Intitulé', 'Clinique'); await dlg().locator('[name=date]').fill('2026-11-10'); await dlg().locator('[name=due]').fill('2026-11-15'); await send('Enregistrer')
    await p.locator('.bill', { hasText: 'Clinique' }).getByRole('button', { name: 'Payer' }).click(); await dlg().locator('.foot .cta').click(); await dlg().waitFor({ state: 'detached' }); await p.getByRole('button', { name: 'Mois précédent' }).click(); await has('Factures impayées au 30/11/2026 : 50 000 FCFA. À ce jour : 0 FCFA.'); await tab('Vue détaillée'); await has('Factures impayées au 30/11/2026 : 50 000 FCFA'); await p.getByRole('button', { name: 'Mois suivant' }).click()
  })
  await test('Montant collé avec des espaces irréguliers : la valeur comprise est affichée', async () => {
    await add('Dépense payée'); const box = dlg().locator('[name=amount]'); await box.focus(); await p.evaluate(() => { const e = document.activeElement, d = new DataTransfer(); d.setData('text', '1 23 4500'); e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true })); document.execCommand('insertText', false, '1 23 4500') }); await dlg().getByText('Montant compris').waitFor(); assert(flat(await dlg().locator('.readas').innerText()).includes('1 234 500 FCFA')); await box.press('Backspace'); assert.equal(await dlg().locator('.readas').count(), 0); await dlg().getByRole('button', { name: 'Fermer' }).click(); await answer('Fermer')
  })
  await test('Mon mois : premier poste visible sans défiler à 360 et 390 px ; sauvegarde et préférences', async () => {
    await tab('Budget'); await p.getByRole('button', { name: 'Préparer' }).click(); await send('Accepter ce budget'); await tab('Mon mois'); await p.getByRole('button', { name: 'Masquer', exact: true }).click()
    for (const [w, h] of [[360, 740], [390, 844]]) { await p.setViewportSize({ width: w, height: h }); await p.evaluate(() => scrollTo(0, 0)); const [row, bar, wide] = await p.evaluate(() => [document.querySelector('#cocher').getBoundingClientRect().top, document.querySelector('.tabs').getBoundingClientRect().top, document.documentElement.scrollWidth]); assert(row < bar - 100 && wide <= w, `${row} ${bar} ${wide}`) }
    await tab('Réglages'); await has('Aucune sauvegarde exportée depuis cet appareil'); await p.getByRole('button', { name: 'Exporter' }).click(); await dlg().getByLabel('Phrase secrète du fichier').fill(FILE); await dlg().getByLabel('Confirmer').fill(FILE); const file = p.waitForEvent('download'); await dlg().getByRole('button', { name: 'Créer le fichier' }).click(); await file; await dlg().waitFor({ state: 'detached' }); await has('Dernière sauvegarde exportée depuis cet appareil : 25/12/2026')
    await p.getByRole('button', { name: 'Effacer les préférences' }).click(); await toast('Préférences d’affichage effacées'); assert.equal(await solde('Banque'), '845 000 FCFA'); await c12.close()
  })
  part = 8
  const at = async (time) => { const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); await c.clock.install({ time: new Date(time) }); const q = await c.newPage(); watch(q); await q.goto(url); p = q; await onDevice(p); await create(); return c }
  const bank = async (opening = '900000') => { await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); await fill('Solde d’ouverture', opening); await fill('Date', '2026-10-01'); await send('Enregistrer') }
  const month = async () => flat(await p.locator('.date .now').innerText())
  await test('Passage en janvier, application ouverte : le mois change seul, après la saisie en cours', async () => {
    const c = await at('2026-12-31T23:55:00Z'); await bank(); assert.equal(await month(), 'Décembre 2026')
    await add('Dépense payée'); await fill('Montant', '5000'); await fill('Catégorie', 'cat-marche'); await fill('Intitulé', 'Réveillon'); await c.clock.runFor(6 * 60_000); assert.equal(await month(), 'Décembre 2026'); assert.equal(await dlg().locator('[name=date]').inputValue(), '2026-12-31'); await send('Enregistrer')
    await c.clock.runFor(2500); await p.getByText('Nouveau mois : janvier 2027.').waitFor(); assert.equal(await month(), 'Janvier 2027'); await tab('Opérations'); await has('0 opération'); await p.getByRole('button', { name: 'Mois précédent' }).click(); await has('Réveillon'); await c.close()
  })
  await test('Autre mois ouvert exprès : il n’est pas quitté ; retour sur l’application le lendemain : la date suit', async () => {
    const c = await at('2026-12-31T23:55:00Z'); await bank(); await p.getByRole('button', { name: 'Mois précédent' }).click(); await c.clock.runFor(6 * 60_000); assert.equal(await month(), 'Novembre 2026'); await p.locator('.date .now').click(); assert.equal(await month(), 'Janvier 2027'); await c.close()
    const c2 = await at('2027-01-31T23:58:00Z'); await bank(); await c2.clock.setFixedTime(new Date('2027-02-01T00:03:00Z')); await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await p.getByText('Nouveau mois : février 2027.').waitFor(); assert.equal(await month(), 'Février 2027'); await c2.close()
  })
  await test('Salaires fixes : reçus seuls au jour de paie, sans case à cocher ni montant affiché ; suppression respectée', async () => {
    const c = await at('2026-12-30T10:00:00Z'); await bank(); await tab('Salaires'); await p.getByRole('button', { name: 'Régler les salaires' }).click()
    for (const [m, n] of [['mem-1', '600000'], ['mem-2', '400000']]) { await dlg().locator(`[name=amount-${m}]`).fill(n); await dlg().locator(`[name=date-${m}]`).fill('2026-12-31') }
    await dlg().getByLabel('Reçu automatiquement').last().uncheck(); await shot('8-salaires'); await send('Enregistrer'); await has('Revenus encaissés 0 FCFA')
    await c.clock.setFixedTime(new Date('2027-02-28T10:00:00Z')); await p.reload(); await onDevice(p); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByRole('button', { name: 'Déverrouiller' }).click(); await p.locator('.top').waitFor()
    const note = p.locator('.demo.notes'); await note.filter({ hasText: 'reçu le' }).first().waitFor(); assert(!/FCFA/.test(await note.allInnerTexts().then((x) => x.join(' ')))); assert(!flat(await p.locator('body').innerText()).includes('600 000')); await shot('8-recu')
    await tab('Salaires'); assert.equal(await month(), 'Février 2027'); await has('Revenus encaissés 600 000 FCFA'); await has('Revenus attendus 1 200 000 FCFA'); assert.equal(await solde('Banque'), '2 700 000 FCFA')
    await tab('Mon mois'); assert.equal(await line('Monsieur DOUKOURE').count() + await line('Madame DOUKOURE').count(), 0)
    await tab('Salaires'); await p.getByRole('button', { name: 'Corriger le salaire de Monsieur' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); await dlg().waitFor({ state: 'detached' }); await p.reload(); await onDevice(p); await unlock(); await p.waitForTimeout(400); await tab('Salaires'); await has('Revenus encaissés 0 FCFA'); assert.equal(await solde('Banque'), '2 100 000 FCFA')
    await tab('Salaires'); await p.getByRole('button', { name: 'Régler les salaires' }).click(); assert(await dlg().getByLabel('Reçu automatiquement').first().isChecked()); await dlg().getByLabel('Reçu automatiquement').first().uncheck(); await send('Enregistrer')
    await c.clock.setFixedTime(new Date('2027-03-31T10:00:00Z')); await p.reload(); await onDevice(p); await unlock(); await p.waitForTimeout(400); await tab('Salaires'); await has('Revenus encaissés 0 FCFA'); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await c.close()
  })
  /* Version 4.6 */
  part = 9
  await test('Liste collée : lue, comparée, enregistrée ; un montant existant est montré avant d’être changé', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('Salaire Monsieur : 310 000\nSalaire Madame : 290 000\nLoyer 80 000, courant 30 000, nourriture 70 000 et santé 40 000 FCFA')
    await dlg().getByText('Dépenses prévues lues').waitFor(); assert(flat(await dlg().innerText()).includes('220 000 FCFA')); await shot('9-liste'); await dlg().getByLabel('Prochain versement').fill('2026-12-25'); await dlg().getByLabel('Reçus automatiquement').uncheck(); await send('Enregistrer 6 montants'); assert((await hero()).includes('380 000 FCFA') && (await hero()).includes('Budget 220 000 FCFA'), await hero())
    await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('loyer 80 000, santé 45 000, zzqx 5 000'); const t = flat(await dlg().innerText()); assert(t.includes('Enregistré aujourd’hui : 40 000 FCFA') && t.includes('Un montant inchangé') && t.includes('Non reconnu : zzqx 5 000'), t); await dlg().getByRole('checkbox').uncheck(); await dlg().getByRole('button', { name: 'Enregistrer', exact: true }).click(); await dlg().getByText('Choisissez au moins une ligne').waitFor(); await dlg().getByRole('checkbox').check(); await send('Enregistrer 1 montant'); assert((await hero()).includes('Budget 225 000 FCFA')); await c.close()
  })
  await test('Bilan du mois : imprévus déduits du budget total, mois dépassé clôturé sans versement puis rouvert', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('Loyer 80 000, courant 30 000 et nourriture 70 000 FCFA'); await send('Enregistrer 3 montants')
    const bilan = async () => flat(await p.locator('#bilan-mois').innerText()), imprevu = async (n, m) => { await p.getByLabel('Dépense non prévue').check(); const x = p.locator('.dkextra form').first(); await x.getByLabel('Motif').fill(n); await x.getByLabel('Montant').fill(m); await x.getByRole('button').click(); await toast(n) }
    await line('Logement').getByRole('checkbox').first().click(); await toast('Logement'); await imprevu('Pneu', '40 000')
    let t = await bilan(); for (const x of ['Budget du mois 245 000 FCFA', 'Dépenses en plus -40 000 FCFA', 'Reste du budget 125 000 FCFA', 'Charges fixes et factures à régler 30 000 FCFA']) assert(t.replace(/[−‑]/g, '-').includes(x), x + ' / ' + t)
    await imprevu('Frigo', '155 000'); t = await bilan(); assert(t.includes('Budget dépassé de 30 000 FCFA'), t); await p.locator('#bilan-mois').evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot('10-bilan')
    await c.clock.setFixedTime(new Date('2027-01-04T10:00:00Z')); await p.reload(); await onDevice(p); await unlock(); assert(flat(await p.locator('#cloture').innerText()).includes('En décembre 2026, budget dépassé de 30 000 FCFA')); await p.locator('#cloture').getByRole('button').click()
    await p.getByRole('button', { name: /^Clôturer décembre/ }).click(); await p.getByRole('button', { name: 'Confirmer la clôture' }).click(); await toast('Décembre 2026 clôturé'); assert((await bilan()).includes('Budget dépassé de 30 000 FCFA')); await p.getByText('sans versement dans la Cagnotte').waitFor(); await p.locator('#bilan-mois').evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot('10-clos')
    await p.reload(); await onDevice(p); await unlock(); assert.equal(await p.locator('#cloture').count(), 0); await p.getByRole('button', { name: 'Mois précédent' }).click(); await p.getByRole('button', { name: 'Rouvrir le mois' }).click(); await p.getByLabel('Motif de la réouverture').fill('Oubli'); await p.getByRole('button', { name: 'Rouvrir', exact: true }).click(); await p.getByRole('button', { name: /^Clôturer décembre/ }).waitFor(); await c.close()
  })
  await test('Du salaire à la Cagnotte : versement voulu, dépassement au total, mois passé proposé à la clôture', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('Salaire Monsieur : 310 000\nSalaire Madame : 290 000\nLoyer 80 000, courant 30 000, nourriture 70 000 et santé 40 000 FCFA'); await dlg().getByLabel('Prochain versement').fill('2026-12-25'); await dlg().getByLabel('Reçus automatiquement').uncheck(); await send('Enregistrer 6 montants')
    await tab('Salaires'); for (const n of ['Monsieur', 'Madame']) { await p.getByRole('button', { name: 'Encaisser le salaire de ' + n }).click(); await send('Enregistrer') }
    assert.equal(await solde('Banque'), '1 500 000 FCFA'); await tab('Épargne'); await p.getByRole('button', { name: 'Alimenter mon épargne' }).click(); await dlg().getByRole('button', { name: 'Continuer' }).click(); await dlg().getByRole('button', { name: 'Confirmer le versement' }).click(); await dlg().waitFor({ state: 'detached' })
    await tab('Mon mois'); const pots = p.locator('#cloture'); await line('Logement').getByRole('checkbox').first().click(); await toast('Logement')
    const box = line('Électricité').getByLabel('Montant réel'); await box.fill('36000'); await saveNow(); await toast('36 000 FCFA'); await p.getByLabel('Dépense non prévue').check(); const x = p.locator('.dkextra form').first(); await x.getByLabel('Motif').fill('Pneu'); await x.getByLabel('Montant').fill('9 000'); await x.getByRole('button').click(); await toast('Pneu')
    assert(flat(await p.locator('.dkbeyond').innerText()).includes('15 000 FCFA')); assert.equal(await solde('Épargne du foyer'), '310 000 FCFA'); assert.equal(await solde('Banque'), '1 065 000 FCFA'); await tab('Mon mois'); await shot('9-mois')
    await c.clock.setFixedTime(new Date('2027-01-04T10:00:00Z')); await p.reload(); await onDevice(p); await unlock(); assert(flat(await pots.innerText()).includes('En décembre 2026, 95 000 FCFA non utilisés'), await pots.innerText()); await pots.scrollIntoViewIfNeeded(); await shot('9-cloture'); await pots.getByRole('button', { name: /Voir et clôturer/ }).click(); assert.equal(await month(), 'Décembre 2026')
    await p.getByRole('button', { name: /^Clôturer décembre/ }).click(); await p.getByRole('button', { name: 'Confirmer la clôture' }).click(); await toast('95 000 FCFA dans la Cagnotte'); assert.equal(await solde('Cagnotte'), '95 000 FCFA'); assert.equal(await solde('Épargne du foyer'), '310 000 FCFA'); await tab('Mon mois'); await p.locator('.date .now').click(); assert.equal(await pots.count(), 0); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await c.close()
  })
  await test('Montant réel : une frappe rapide remplace toujours le montant proposé, au clavier comme au doigt', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('courant 30 000'); await send('Enregistrer 1 montant')
    const l = line('Électricité'), box = l.getByLabel('Montant réel')
    for (const [how, delay] of [['focus', 0], ['focus', 30], ['click', 0], ['click', 30]]) { await box[how](); await p.keyboard.type('36000', { delay }); assert.equal(flat(await box.inputValue()), '36 000', how + delay); await l.getByRole('button', { name: 'Fermer' }).click(); await p.evaluate(() => document.activeElement.blur()) }
    await c.close()
  })
  /* Version 4.7 */
  part = 10
  await test('Montants payés collés : prévu et payé d’un seul geste, rien en double en recollant', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); const list = 'Courant : 30 000, payé 30 000\nNourriture : 70 000, payé 52 500\nDivers : payé 7 300', open = async () => { await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill(list) }
    await open(); await shot('10-colle-paye'); await send('Enregistrer 5 montants'); await toast('Montants enregistrés'); assert((await hero()).includes('Dépensé · FCFA 89 800 FCFA'), await hero()); assert(flat(await line('Alimentation').innerText()).includes('Reste 17 500 FCFA'))
    await open(); await dlg().getByText('5 montants inchangés').waitFor(); await dlg().getByLabel('Ma liste').fill('Courant : 55 000, payé 55 000'); await send('Enregistrer 2 montants'); await toast('Montants enregistrés'); assert((await hero()).includes('Dépensé · FCFA 114 800 FCFA')); assert(flat(await line('Électricité').innerText()).includes('Prévu 55 000 FCFA'))
    await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('Courant payé 10 000'); assert(!(await dlg().getByRole('checkbox').first().isChecked())); await c.close()
  })
  const paste = async (text, button) => { await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill(text); await send(button) }
  await test('Dépense non utilisée : montant libéré, conservé après réouverture, mis dans la Cagnotte, réversible', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); await paste('Loyer 80 000, courant 30 000, nourriture 70 000', 'Enregistrer 3 montants'); await line('Santé').waitFor() // ajoutée d'office juste après
    const off = (n) => p.getByLabel('Non utilisée : ' + n), before = await hero(); await off('Électricité').click(); await toast('non utilisée'); assert(flat(await line('Électricité').innerText()).includes('Non utilisée ce mois-ci')); assert.notEqual(await hero(), before); await line('Électricité').scrollIntoViewIfNeeded(); await shot('10-non-utilisee')
    await p.reload(); await onDevice(p); await unlock(); assert(await off('Électricité').isChecked()); await off('Électricité').click(); await toast('de nouveau prévue'); assert.equal(await hero(), before); await off('Électricité').click(); await toast('non utilisée')
    await line('Logement').getByRole('checkbox').first().click(); await toast('80 000 FCFA'); assert.equal(await off('Logement / Loyer').count(), 0)
    await p.getByRole('button', { name: /^Clôturer décembre/ }).click(); assert(await p.getByLabel('Électricité : 30 000 FCFA').isChecked()); await p.getByRole('button', { name: 'Confirmer la clôture' }).click(); await toast('dans la Cagnotte'); assert.equal(await off('Électricité').count(), 0); assert.equal(await solde('Cagnotte'), '165 000 FCFA')
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await c.close()
  })
  await test('Salaires permanents : collés une fois, reçus seuls chaque mois, sans rien sur Mon mois', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); await p.getByRole('button', { name: 'Coller ma liste' }).click(); await dlg().getByLabel('Ma liste').fill('Salaire Monsieur : 310 000\nSalaire Madame : 290 000'); await dlg().getByLabel('Prochain versement').fill('2026-12-28'); assert(await dlg().getByLabel('Reçus automatiquement').isChecked()); await send('Enregistrer 2 montants')
    assert.equal(await p.locator('.dkline').count(), 0)
    await c.clock.setFixedTime(new Date('2027-02-28T10:00:00Z')); await p.reload(); await onDevice(p); await unlock(); await p.waitForTimeout(400); await tab('Salaires'); await has('Revenus encaissés 600 000 FCFA'); assert.equal(await solde('Banque'), '2 700 000 FCFA'); await c.close()
  })
  await test('Photo mélangée : catégories distinguées article par article, corrigées puis enregistrées ensemble', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); await paste('Nourriture 70 000, santé 40 000, loyer 80 000', 'Enregistrer 3 montants')
    const give = async (rows) => { const b = await p.evaluate((rows) => { const c = document.createElement('canvas'); c.width = 760; c.height = 90 + rows.length * 52; const x = c.getContext('2d'); x.fillStyle = '#f4f1ea'; x.fillRect(0, 0, 760, c.height); x.fillStyle = '#222'; x.font = '28px monospace'; rows.forEach((t, i) => x.fillText(t, 50, 70 + i * 52)); return c.toDataURL('image/png').split(',')[1] }, rows); await p.getByLabel('Choisir la photo d’un reçu').setInputFiles({ name: 'recu.png', mimeType: 'image/png', buffer: Buffer.from(b, 'base64') }) }
    const sort = p.locator('.dksort'), T = ['SUPERETTE LES PALMIERS', '22/12/2026', '', 'RIZ PARFUME          4 750', 'LESSIVE OMO          3 000', 'DOLIPRANE            1 200', 'TOTAL A PAYER  8 950 FCFA', 'ESPECES             10 000', 'MONNAIE RENDUE       1 050']
    await give(T); await sort.waitFor({ timeout: 30000 }); let t = flat(await sort.innerText()); assert(t.includes('3 articles, 3 catégories') && t.includes('Alimentation') && t.includes('Pharmacie') && t.includes('Entretien n’a pas de montant prévu'), t); await sort.scrollIntoViewIfNeeded(); await shot('10-articles')
    await sort.getByLabel(/Catégorie de lessive/i).selectOption('cat-alimentation'); assert(flat(await sort.innerText()).includes('7 750 FCFA')); await sort.getByRole('button', { name: /^Enregistrer/ }).click(); await toast('Alimentation 7 750 FCFA, Pharmacie 1 200 FCFA'); assert((await hero()).includes('Dépensé · FCFA 8 950 FCFA')); await p.locator('.dkkept').getByRole('button', { name: 'C’est bon' }).click()
    // Reçu sûr, rangé seul, puis repris article par article : remplacé, pas ajouté.
    await give(['SUPERETTE LES PALMIERS', '23/12/2026', '', 'POULET               9 950', 'DOLIPRANE            1 250', 'TOTAL A PAYER 11 200 FCFA', 'ESPECES             20 000', 'MONNAIE RENDUE       8 800']); await p.locator('.dkkept').waitFor({ timeout: 30000 }); assert((await hero()).includes('Dépensé · FCFA 20 150 FCFA'), await hero()); await p.getByRole('button', { name: /Voir les 2 articles/ }).click(); await sort.getByLabel(/Catégorie de doliprane/i).selectOption('cat-sante'); await sort.getByRole('button', { name: /^Enregistrer/ }).click(); await toast('Santé 1 250 FCFA'); assert((await hero()).includes('Dépensé · FCFA 20 150 FCFA'), await hero()); await p.locator('.dkkept').getByRole('button', { name: 'C’est bon' }).click()
    // Liste de dépenses photographiée : jamais enregistrée sans validation.
    await give(['LISTE DES DEPENSES', '', 'Loyer        80 000', 'Medicaments   4 000']); await sort.waitFor({ timeout: 30000 }); t = flat(await sort.innerText()); assert(t.includes('Logement') && t.includes('cette liste n’a pas de total'), t); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await sort.getByRole('button', { name: 'Annuler' }).click(); assert((await hero()).includes('Dépensé · FCFA 20 150 FCFA')); await c.close()
  })
  await test('Montant prévu changé en deux gestes : ce mois et les suivants ; coin « Non utilisé » additionné par mois', async () => {
    const c = await at('2026-12-25T10:00:00Z'); await bank(); await paste('Loyer 80 000, courant 30 000, éducation 41 mil', 'Enregistrer 3 montants')
    assert.equal(await p.getByText('Modifier le prévu').count(), 0); await p.getByRole('button', { name: 'Montant prévu : Éducation' }).click(); await p.getByLabel('Montant prévu en FCFA : Éducation').fill('52000'); await shot('10-prevu'); await saveNow(); await toast('prévu 52 000'); assert(flat(await line('Éducation').innerText()).includes('Prévu 52 000 FCFA'))
    const corner = p.locator('#non-utilise'), sum = async () => flat(await corner.locator('.sub strong').innerText()); assert.equal(await sum(), '0 FCFA')
    await p.getByLabel('Non utilisée : Éducation').click(); await toast('non utilisée'); await p.getByLabel('Montant réel : Électricité').fill('22000'); await saveNow(); await toast('poste terminé')
    assert.equal(await sum(), '60 000 FCFA'); const t = flat(await corner.innerText()); assert(t.includes('Éducation Non utilisée 52 000 FCFA') && t.includes('Électricité 22 000 FCFA sur 30 000 FCFA 8 000 FCFA'), t); await corner.scrollIntoViewIfNeeded(); await shot('10-coin')
    // Le mois suivant reprend le nouveau montant ; décembre terminé, la Santé ajoutée d'office et non dépensée entre dans son total, le loyer oublié est signalé à part.
    await c.clock.setFixedTime(new Date('2027-01-05T10:00:00Z')); await p.reload(); await onDevice(p); await unlock(); assert(flat(await line('Éducation').innerText()).includes('Prévu 52 000 FCFA')); await p.getByLabel('Non utilisée : Éducation').click(); await toast('non utilisée')
    await corner.getByText('Tous les mois : 177 000 FCFA').click(); await corner.getByRole('button', { name: 'Décembre 2026' }).click(); assert.equal(await sum(), '125 000 FCFA'); assert(flat(await corner.innerText()).includes('À vérifier, hors total : 80 000 FCFA')); await p.getByLabel('Non utilisée : Logement / Loyer').click(); await corner.locator('.sub strong', { hasText: /^205\s000\sFCFA$/ }).waitFor() /* le message précédent, identique, est encore affiché */
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await c.close()
  })
  part = 0
  await test('Aucune erreur JavaScript ni violation de la politique de sécurité', async () => assert.deepEqual(problems, []))
  await browser.close(); server.close()
  for (const r of results) console.log(r.join(' | '))
  const ko = results.filter((r) => r[0] === 'ÉCHOUÉ').length
  console.log(`${results.length - ko}/${results.length} réussis`); process.exit(ko ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
