/**
 * Parcours de bout en bout sur le fichier livré (../v2/index.html), au format téléphone, avec des données fictives.
 * Prérequis : Playwright et Chromium disponibles. SHOTS=dossier enregistre des captures.
 * PART=1 ou PART=2 n'exécute qu'une moitié : les deux sont indépendantes et peuvent tourner en parallèle.
 * FAST=1 s'arrête au premier échec.
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert')
const root = path.join(__dirname, '../../../v2'), shots = process.env.SHOTS
const PASS = 'quatre mots fictifs ici', FILE = 'phrase du fichier fictive'
const results = []
let part = 1
async function test(name, fn) {
  if (process.env.PART && part && String(part) !== process.env.PART) return
  try { await fn(); results.push(['RÉUSSI', name]) } catch (e) { results.push(['ÉCHOUÉ', name, String(e.message).split('\n').slice(0, 4).join(' ')]); if (process.env.FAST) { for (const r of results) console.log(r.join(' | ')); process.exit(1) } }
}
;(async () => {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' }
  const server = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'index.html' : path.basename(q.url)); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() } r.setHeader('content-type', TYPES[path.extname(f)]); r.end(fs.readFileSync(f)) }).listen(0)
  const url = `http://localhost:${server.address().port}/`
  const browser = await chromium.launch(), problems = []
  const watch = (p) => { p.setDefaultTimeout(3500); p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/favicon/.test(m.text() + m.location().url) && problems.push(m.text())); p.on('dialog', (d) => d.accept()) }
  const open = async (opts = {}) => { const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true, ...opts }); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') }); const p = await c.newPage(); watch(p); await p.goto(url); return [c, p] }
  let [ctx, p] = await open()
  const flat = (s) => s.replace(/[\s\u00a0\u202f]+/g, ' ')
  const dlg = () => p.locator('dialog[open]')
  const fill = async (label, v, scope = dlg()) => { const f = scope.getByLabel(label, { exact: false }).first(); (await f.evaluate((e) => e.tagName)) === 'SELECT' ? await f.selectOption(v) : await f.fill(v) }
  const send = async (name) => { await dlg().getByRole('button', { name, exact: true }).click(); await dlg().waitFor({ state: 'detached' }) }
  const NAMES = { Journal: 'Opérations', Charges: 'Factures' }
  const tab = async (name) => {
    const n = NAMES[name] ?? name
    if ((p.viewportSize()?.width ?? 0) >= 1000) return p.locator('.side button', { hasText: n }).click()
    if (['Accueil', 'Opérations', 'Budget'].includes(n)) return p.locator('.tabs button', { hasText: n }).click()
    await p.locator('.tabs button', { hasText: 'Menu' }).click(); await dlg().locator('button', { hasText: n }).click(); await dlg().waitFor({ state: 'detached' })
  }
  const more = () => p.getByText('Tous les indicateurs du mois').click()
  const add = async (n) => { await p.locator('.add:visible').click(); await dlg().getByRole('button', { name: n }).click() }
  const mode = (n) => dlg().locator('.choice label', { hasText: new RegExp('^' + n + '$') }).click()
  const main = async () => flat(await p.locator('main').innerText())
  const has = async (t) => { const x = await main(); assert(x.includes(t), `attendu « ${t} », observé : ${x.slice(0, 500)}`) }
  const shot = async (n) => { if (shots) { await p.waitForTimeout(100); await p.screenshot({ path: `${shots}/${n}.png` }) } }
  const solde = async (name) => { await tab('Comptes'); return flat(await p.locator('.line', { hasText: name }).first().locator('strong').innerText()) }
  const unlock = async (pass = PASS) => { await p.getByLabel('Phrase secrète').fill(pass); await p.getByRole('button', { name: 'Déverrouiller' }).click(); await p.locator('.top').waitFor() }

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
    await shot('1-erreur'); await dlg().getByRole('button', { name: 'Fermer' }).click()
  })
  await test('Revenus : salaire encaissé et revenu attendu séparés', async () => {
    await add('Revenu'); await fill('Montant', '600 000'); await send('Enregistrer')
    await add('Revenu'); await fill('Montant', '400000'); await mode('Madame'); await fill('Source', 'rev-4'); await mode('Attendu'); await send('Enregistrer')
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
    await bill().getByRole('button', { name: 'Payer', exact: true }).click(); assert.equal(await dlg().getByLabel('Montant').first().inputValue(), '10000'); await send('Confirmer')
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
    await tab('Budget'); const dec = await main(); await p.getByRole('button', { name: 'Mois suivant' }).click(); await p.getByRole('button', { name: 'Préparer' }).click(); assert.equal(await dlg().getByLabel('Aide-ménagère', { exact: false }).first().inputValue(), '60000')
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
    await q.locator('.tabs button', { hasText: 'Opérations' }).click(); assert.equal(await q.locator('.line', { hasText: 'Onglet' }).count(), 2); await q.close(); await p.reload(); await unlock()
  })
  let before, file = path.join(os.tmpdir(), 'ffos-test.ffos')
  await test('I. Sauvegarde exportée, chiffrée, restaurée à l’identique sur un appareil neuf', async () => {
    await tab('Accueil'); await tab('Réglages'); await p.getByRole('button', { name: 'Exporter', exact: true }).click(); await fill('Phrase secrète du fichier', FILE); await fill('Confirmer', FILE)
    const [d] = await Promise.all([p.waitForEvent('download'), dlg().getByRole('button', { name: 'Créer le fichier' }).click()]); await d.saveAs(file); assert(!fs.readFileSync(file, 'utf8').includes('SODECI'))
    await tab('Accueil'); before = await main(); await shot('5-accueil'); const [c2, p2] = await open(); const old = p; p = p2
    await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer' }).click(); await tab('Réglages')
    await p.getByRole('button', { name: 'Restaurer', exact: true }).click(); await dlg().getByLabel('Fichier', { exact: true }).setInputFiles(file); await fill('Phrase secrète', FILE); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByText('Sauvegarde du').waitFor(); await send('Remplacer par cette sauvegarde')
    await tab('Accueil'); const clean = (s) => s.replace(/Aucune sauvegarde exportée depuis cet appareil ›/, '').replace(/\s+/g, ' '); assert.equal(clean(await main()), clean(before)); p = old; await c2.close()
  })
  await test('Verrouillage automatique après inactivité', async () => { await ctx.clock.fastForward(11 * 60_000); await p.getByRole('button', { name: 'Déverrouiller' }).waitFor(); await unlock() })
  await test('Passage au Canada : heure de Montréal, catégories ajoutées, comptes intacts', async () => {
    await tab('Réglages'); await p.getByLabel('Contexte').selectOption('CA'); await p.getByText('Réglage enregistré').waitFor(); assert.equal(await p.getByLabel('Fuseau horaire').inputValue(), 'America/Toronto')
    assert.equal(await solde('Orange Money'), '35 000 FCFA'); await ctx.clock.setFixedTime(new Date('2027-01-01T01:30:00Z'))
    await p.reload(); await unlock(); await add('Dépense payée'); assert.equal(await dlg().locator('option', { hasText: 'Chauffage' }).count(), 1); assert.equal(await dlg().getByLabel('Date de la dépense').inputValue(), '2026-12-31'); await dlg().getByRole('button', { name: 'Fermer' }).click()
  })
  await test('J. Téléphone étroit (320 px) : aucun débordement, cibles tactiles suffisantes', async () => {
    await p.setViewportSize({ width: 320, height: 640 })
    for (const t of ['Accueil', 'Journal', 'Salaires', 'Charges', 'Budget', 'Comptes', 'projets', 'Bilan', 'Devises', 'Catégories', 'Réglages']) { await tab(t); const r = await p.evaluate(() => ({ w: document.documentElement.scrollWidth, small: [...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 40).map((b) => b.innerText) })); assert(r.w <= 320, `${t} déborde : ${r.w}px`); assert.deepEqual(r.small, [], t) }
    await add('Dépense payée'); assert(await dlg().evaluate((e) => e.scrollWidth <= e.clientWidth)); await p.keyboard.press('Escape'); await dlg().waitFor({ state: 'detached' })
  })
  await test('Rapprochement : écart tracé, solde aligné, dépenses inchangées', async () => {
    await tab('Bilan'); const spent = await main(); await tab('Comptes'); await p.locator('.line', { hasText: 'Orange Money' }).click(); await dlg().getByRole('button', { name: 'Rapprocher' }).click()
    await fill('Solde réel', '34500'); await fill('Motif', 'Frais de retrait oubliés'); await send('Enregistrer l’écart'); assert.equal(await solde('Orange Money'), '34 500 FCFA'); await tab('Bilan'); assert.equal(await main(), spent)
  })
  await test('Journal : recherche, filtres et export CSV', async () => {
    await tab('Journal'); await p.locator('label', { hasText: 'Toutes les dates' }).click(); await p.getByLabel('Rechercher').fill('sodeci'); await has('2 opérations'); await p.getByLabel('Rechercher').fill('')
    await p.getByText('Filtres').click(); const main$ = p.locator('main'); const pick = async (l, v) => { await main$.getByLabel(l, { exact: true }).selectOption(v); const n = await p.locator('main .line').count(); await main$.getByRole('button', { name: 'Effacer' }).click(); return n }
    assert.equal(await pick('Type', 'Change'), 1); assert.equal(await pick('Statut', 'attendu'), 1); assert.equal(await pick('Personne', 'mem-2'), 1); assert.equal(await pick('Catégorie', 'cat-sante'), 1)
    const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exporter en CSV' }).click()]); const csv = fs.readFileSync(await d.path(), 'utf8'); assert(csv.startsWith('\ufeffDate;Type;')); assert(csv.includes('SODECI 2')); assert.equal(csv.split('\r\n').length - 1, await p.locator('main .line').count())
  })
  await test('Copie automatique : retour à l’état d’avant restauration', async () => {
    await add('Dépense payée'); await fill('Montant', '99'); await fill('Catégorie', 'cat-divers'); await fill('Compte', await p.locator('dialog select[name=accountId] option', { hasText: 'Orange' }).getAttribute('value')); await send('Enregistrer'); assert.equal(await solde('Orange Money'), '34 401 FCFA')
    await tab('Réglages'); await p.getByRole('button', { name: 'Restaurer', exact: true }).click(); await dlg().getByLabel('Fichier', { exact: true }).setInputFiles(file); await fill('Phrase secrète', FILE); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByText('Sauvegarde du').waitFor(); await send('Remplacer par cette sauvegarde')
    assert.equal(await solde('Orange Money'), '35 000 FCFA'); await tab('Réglages'); await p.getByText('Copies automatiques (').click(); await p.locator('.line', { hasText: 'Avant restauration' }).first().click(); await fill('Phrase secrète', PASS); await dlg().getByRole('button', { name: 'Ouvrir la copie' }).click(); await dlg().getByRole('button', { name: 'Revenir à cette copie' }).waitFor(); await send('Revenir à cette copie')
    assert.equal(await solde('Orange Money'), '34 401 FCFA')
  })
  await test('Phrase secrète changée : l’ancienne ne fonctionne plus', async () => {
    const next = 'nouvelle phrase fictive'; await tab('Réglages'); await p.getByRole('button', { name: 'Phrase secrète' }).click(); await fill('Phrase actuelle', PASS); await fill('Nouvelle phrase', next); await fill('Confirmer', next); await send('Changer')
    await p.locator('.locknow').click(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByRole('button', { name: 'Déverrouiller' }).click(); await p.getByText('Phrase secrète incorrecte').waitFor(); await unlock(next); assert.equal(await solde('Orange Money'), '34 401 FCFA')
  })
  await test('Reprise d’une vraie sauvegarde .dk de l’ancienne application', async () => {
    const [c3, p3] = await open(); p = p3
    await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer' }).click(); await p.getByRole('button', { name: /Reprendre une sauvegarde/ }).click(); await p.getByRole('button', { name: 'Restaurer', exact: true }).click()
    await dlg().getByLabel('Fichier', { exact: true }).setInputFiles(path.join(__dirname, '../fixtures/sauvegarde-v1-fictive.json')); await fill('Phrase secrète', 'sauvegarde-fictive'); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByRole('button', { name: 'Vérifier la reprise' }).click(); await dlg().getByText('sans écart').waitFor(); await shot('6-reprise'); await send('Remplacer par cette sauvegarde')
    assert.equal(await solde('Compte repris FCFA'), '422 500 FCFA'); assert.equal(await solde('Installation Canada'), '150 000 FCFA'); await c3.close()
  })
  /* Parcours de la version « Gestion Douk family » */
  part = 2
  const create = async () => { await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer', exact: true }).click(); await p.locator('.top').waitFor() }
  let c4; [c4, p] = await open()
  await test('Mise en route : compte, salaires de Monsieur et Madame, charges habituelles, budget proposé', async () => {
    assert.equal(await p.title(), 'Gestion Douk family'); await create(); await has('0 étape sur 4')
    await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Banque'); await fill('Solde d’ouverture', '300000'); await send('Enregistrer'); await has('1 étape sur 4')
    await p.getByRole('button', { name: /Régler les salaires/ }).click(); await dlg().locator('[name=amount-mem-1]').fill('650000'); await dlg().locator('[name=amount-mem-2]').fill('480000'); for (const m of ['mem-1', 'mem-2']) await dlg().locator(`[name=date-${m}]`).fill('2026-12-26'); await shot('7-salaires'); await send('Enregistrer')
    await p.getByRole('button', { name: /Régler les charges/ }).click(); await dlg().locator('[name=cat-electricite]').fill('30000'); await dlg().locator('[name=date-cat-electricite]').fill('2026-12-28'); await dlg().locator('[name=cat-menage]').fill('60000'); await dlg().locator('[name=cat-loisirs]').fill('25000'); await send('Enregistrer'); await has('3 étapes sur 4')
    await p.getByRole('button', { name: /Établir le budget du mois/ }).click(); assert.equal(await dlg().getByLabel('Revenus prévus').inputValue(), '1130000'); await send('Accepter ce budget'); assert(!(await main()).includes('Mise en route')); await shot('8-accueil')
    assert.equal(await solde('Banque'), '300 000 FCFA')
  })
  await test('Salaires : encaisser celui de Monsieur, attendre celui de Madame, corriger puis supprimer', async () => {
    await tab('Salaires'); await has('Revenus attendus 1 130 000 FCFA'); await p.getByRole('button', { name: 'Encaisser le salaire de Monsieur' }).click(); await fill('Montant', '655000'); await send('Enregistrer')
    await has('Revenus encaissés 655 000 FCFA'); await has('Revenus attendus 480 000 FCFA'); assert.equal(await solde('Banque'), '955 000 FCFA')
    await tab('Salaires'); await p.locator('.bill .line', { hasText: 'Salaire Monsieur' }).click(); await fill('Montant', '650000'); await send('Enregistrer'); await has('Revenus encaissés 650 000 FCFA'); assert.equal(await solde('Banque'), '950 000 FCFA')
    await add('Revenu'); await fill('Montant', '5000'); await fill('Source', 'rev-2'); await fill('Intitulé', 'Prime test'); await send('Enregistrer'); await tab('Salaires'); await p.locator('.bill .line', { hasText: 'Prime test' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); await dlg().waitFor({ state: 'detached' }); assert.equal(await solde('Banque'), '950 000 FCFA')
  })
  await test('Saisie en série : raccourci de catégorie, « Enregistrer et continuer »', async () => {
    await add('Dépense payée'); await fill('Montant', '20000'); await dlg().locator('.chips button', { hasText: 'Marché' }).click(); assert.equal(await dlg().locator('[name=categoryId]').inputValue(), 'cat-marche'); await dlg().getByRole('button', { name: 'Enregistrer et continuer' }).click()
    await p.waitForFunction(() => document.querySelector('dialog [name=amount]').value === ''); await fill('Montant', '7000'); await dlg().locator('.chips button', { hasText: 'Imprévus' }).click(); await send('Enregistrer'); await tab('Journal'); await has('3 opérations'); assert.equal(await solde('Banque'), '923 000 FCFA')
  })
  await test('Graphiques : lecture des valeurs, changement de mois, opérations derrière une barre', async () => {
    await tab('Accueil'); const read = async (sel) => flat(await p.locator(sel).first().innerText())
    assert((await read('.chart.dark .readout')).includes('923 000 FCFA')); await p.locator('.chart.dark svg').focus(); for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowRight')
    // Fin de mois : 923 000 + 480 000 attendus − 30 000 d'électricité, identique à l'indicateur.
    assert.equal(await read('.chart.dark .readout'), '31/12/2026 · prévision 1 373 000 FCFA'); await has('Fin de mois estimée 1 373 000 FCFA')
    const month = p.locator('.chart .hit').last(); assert((await month.getAttribute('aria-label')).replace(/\s/g, ' ').includes('encaissé 650 000 FCFA, dépensé 27 000 FCFA')); await p.locator('.chart .hit').nth(4).click(); await p.locator('.date', { hasText: 'Novembre 2026' }).waitFor(); await p.locator('.date .now').click(); await p.locator('.date', { hasText: 'Décembre 2026' }).waitFor()
    await p.locator('.rank', { hasText: 'Alimentation' }).click(); await has('Payé en décembre 2026 · Alimentation'); await has('1 opération'); await p.locator('.chip').click(); await tab('Journal'); await has('3 opérations')
  })
  await test('Calendrier : échéance visible au bon jour, confirmée depuis le jour', async () => {
    await tab('Charges'); await p.getByRole('button', { name: 'Calendrier' }).click(); await p.locator('.calendar').getByRole('button', { name: /lundi 28 décembre : 1 échéance/ }).click(); await shot('9-calendrier'); await p.locator('.bill', { hasText: 'Électricité' }).getByRole('button', { name: 'Confirmer', exact: true }).click(); await send('Enregistrer'); await p.locator('.bill', { hasText: 'Payée' }).waitFor(); assert.equal(await solde('Banque'), '893 000 FCFA')
  })
  await test('Charge récurrente : modification puis suppression', async () => {
    await tab('Charges'); await p.getByRole('button', { name: 'Récurrentes' }).click(); await p.locator('.line', { hasText: 'Loisirs' }).click(); await fill('Montant prévu', '30000'); await send('Enregistrer'); await has('30 000 FCFA'); await p.locator('.line', { hasText: 'Loisirs' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); await dlg().waitFor({ state: 'detached' }); assert.equal(await p.locator('main .line', { hasText: 'Loisirs' }).count(), 0)
  })
  await test('Projet : création, versement, progression et simulation', async () => {
    await add('Projet d’épargne'); await fill('Nom', 'Installation Canada'); await fill('Objectif', '1000000'); await fill('Échéance', '2027-12'); await send('Enregistrer'); await tab('projets'); await p.getByRole('button', { name: 'Verser' }).click(); await fill('Montant', '100000'); await send('Enregistrer'); await has('10 %'); await has('75 000 FCFA par mois nécessaires')
    await p.getByRole('button', { name: 'Simuler' }).click(); await p.getByLabel(/Si nous versons/).fill('100000'); await has('Réaliste Septembre 2027 100 000 FCFA par mois, 9 mois Dans les temps'); await has('Défavorable Janvier 2028'); await shot('10-projet'); assert.equal(await solde('Banque'), '793 000 FCFA')
  })
  await test('Devise d’affichage : totaux convertis avec un taux daté, opérations inchangées', async () => {
    await tab('Devises'); await p.getByRole('button', { name: '+ Taux' }).click(); await fill('1 dollar canadien', '400'); await fill('Source', 'Taux fictif'); await send('Enregistrer'); await p.locator('.money button', { hasText: '$ CA' }).click(); await p.getByText('Totaux affichés en $ CA').waitFor()
    await tab('Accueil'); await has('Trésorerie aujourd’hui 1 982,50 $ CA'); await has('1 $ CA = 400 FCFA (Taux fictif)'); await tab('Journal'); await has('20 000 FCFA'); await p.locator('.money button', { hasText: 'FCFA' }).click(); await tab('Accueil'); await has('Trésorerie aujourd’hui 793 000 FCFA')
  })
  await test('Fermeture complète puis réouverture : tout est conservé', async () => {
    await p.close(); p = await c4.newPage(); watch(p); await p.goto(url); await unlock(); await has('Trésorerie aujourd’hui 793 000 FCFA'); await tab('projets'); await has('Installation Canada')
  })
  await test('Hors connexion : l’application s’ouvre et enregistre', async () => {
    await p.evaluate(() => navigator.serviceWorker.ready); await c4.setOffline(true); await p.reload(); await unlock(); await add('Dépense payée'); await fill('Montant', '3000'); await fill('Catégorie', 'cat-divers'); await send('Enregistrer'); assert.equal(await solde('Banque'), '790 000 FCFA'); await c4.setOffline(false)
  })
  await test('Découverte : données fictives, aucune écriture sur l’appareil', async () => {
    const [c5, p5] = await open(); p = p5; await p.getByRole('button', { name: /données d’exemple/ }).click(); await p.locator('.top').waitFor(); await add('Dépense payée'); await fill('Montant', '1000'); await fill('Catégorie', 'cat-divers'); await send('Enregistrer'); await tab('Réglages'); await has('Indisponibles avec les données d’exemple')
    const stored = await p.evaluate(() => new Promise((ok) => { const r = indexedDB.open('family-finance-os'); r.onsuccess = () => { const q = r.result.transaction('vault').objectStore('vault').count(); q.onsuccess = () => ok(q.result) } })); assert.equal(stored, 0); await p.getByRole('button', { name: 'Quitter', exact: true }).click(); await p.getByText('Créer le budget du foyer').waitFor(); await c5.close()
  })
  await test('Ordinateur (1 360 px) : menu latéral, onze écrans, saisie et fichier ouvert sans site', async () => {
    const c6 = await browser.newContext({ viewport: { width: 1360, height: 860 } }); p = await c6.newPage(); watch(p); await p.goto('file://' + path.join(root, 'index.html')); await create()
    await p.getByRole('button', { name: /Créer un premier compte/ }).click(); await fill('Nom du compte', 'Caisse'); await fill('Solde d’ouverture', '10000'); await send('Enregistrer'); await add('Dépense payée'); await fill('Montant', '2500'); await fill('Catégorie', 'cat-divers'); await send('Enregistrer')
    for (const t of ['Accueil', 'Journal', 'Salaires', 'Charges', 'Budget', 'Comptes', 'projets', 'Bilan', 'Devises', 'Catégories', 'Réglages']) { await tab(t); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), t) }
    await p.reload(); await unlock(); assert.equal(await solde('Caisse'), '7 500 FCFA'); await c6.close()
  })
  part = 0
  await test('Aucune erreur JavaScript ni violation de la politique de sécurité', async () => assert.deepEqual(problems, []))
  await browser.close(); server.close()
  for (const r of results) console.log(r.join(' | '))
  const ko = results.filter((r) => r[0] === 'ÉCHOUÉ').length
  console.log(`${results.length - ko}/${results.length} réussis`); process.exit(ko ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
