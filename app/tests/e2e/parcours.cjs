/**
 * Parcours de bout en bout sur le fichier livré (../v2/index.html), au format téléphone, avec des données fictives.
 * Prérequis : Playwright et Chromium disponibles. SHOTS=dossier enregistre des captures.
 */
const { chromium } = require('playwright')
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert')
const root = path.join(__dirname, '../../../v2'), shots = process.env.SHOTS
const PASS = 'quatre mots fictifs ici', FILE = 'phrase du fichier fictive'
const results = []
async function test(name, fn) {
  try { await fn(); results.push(['RÉUSSI', name]) } catch (e) { results.push(['ÉCHOUÉ', name, String(e.message).split('\n').slice(0, 4).join(' ')]) }
}
;(async () => {
  const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(fs.readFileSync(path.join(root, 'index.html'))) }).listen(0)
  const url = `http://localhost:${server.address().port}/`
  const browser = await chromium.launch(), problems = []
  const watch = (p) => { p.setDefaultTimeout(3500); p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/favicon/.test(m.text() + m.location().url) && problems.push(m.text())); p.on('dialog', (d) => d.accept()) }
  const open = async (opts = {}) => { const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true, ...opts }); await c.clock.install({ time: new Date('2026-12-25T10:00:00Z') }); const p = await c.newPage(); watch(p); await p.goto(url); return [c, p] }
  let [ctx, p] = await open()
  const flat = (s) => s.replace(/[\s\u00a0\u202f]+/g, ' ')
  const dlg = () => p.locator('dialog[open]')
  const fill = async (label, v, scope = dlg()) => { const f = scope.getByLabel(label, { exact: false }).first(); (await f.evaluate((e) => e.tagName)) === 'SELECT' ? await f.selectOption(v) : await f.fill(v) }
  const send = async (name) => { await dlg().getByRole('button', { name, exact: true }).click(); await dlg().waitFor({ state: 'detached' }) }
  const tab = (n) => p.locator('.tabs button', { hasText: n }).click()
  const add = async (n) => { await p.locator('.add').click(); await dlg().getByRole('button', { name: n }).click() }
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
    await add('Dépense payée'); await fill('Montant', '12,5'); await fill('Catégorie', 'cat-marche'); await dlg().getByRole('button', { name: 'Enregistrer' }).click()
    await dlg().getByText('Montant illisible').waitFor(); assert.equal(await dlg().getByLabel('Montant').first().inputValue(), '12,5')
    await shot('1-erreur'); await dlg().getByRole('button', { name: 'Fermer' }).click()
  })
  await test('Revenus : salaire encaissé et revenu attendu séparés', async () => {
    await add('Revenu'); await fill('Montant', '600 000'); await send('Enregistrer')
    await add('Revenu'); await fill('Montant', '400000'); await fill('Bénéficiaire', 'mem-2'); await fill('Source', 'rev-4'); await mode('Attendu'); await send('Enregistrer')
    await tab('Accueil'); await has('Revenus encaissés 600 000 FCFA'); await has('Revenus attendus 400 000 FCFA')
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
    await tab('Accueil'); await has('Revenus encaissés 600 000 FCFA'); await has('Épargne du mois 50 000 FCFA')
  })
  await test('Double clic sur Enregistrer : une seule opération', async () => {
    await add('Dépense payée'); await fill('Montant', '1000'); await fill('Catégorie', 'cat-divers'); await fill('Intitulé', 'Unique'); await fill('Compte', await p.locator('dialog select[name=accountId] option', { hasText: 'Banque foyer' }).getAttribute('value'))
    await dlg().getByRole('button', { name: 'Enregistrer' }).dblclick(); await dlg().waitFor({ state: 'detached' }); await tab('Journal'); assert.equal(await p.locator('.line', { hasText: 'Unique' }).count(), 1)
  })
  await test('Suppression confirmée puis restauration depuis la corbeille', async () => {
    await p.locator('.line', { hasText: 'Unique' }).click(); await dlg().getByRole('button', { name: 'Supprimer' }).click(); await dlg().waitFor({ state: 'detached' }); assert.equal(await solde('Banque foyer'), '984 350 FCFA')
    await p.getByRole('button', { name: 'Réglages' }).click(); await p.getByText('1 fiche').click(); await p.locator('.bill', { hasText: 'Unique' }).getByRole('button', { name: 'Restaurer' }).click(); await p.getByText('Fiche restaurée').waitFor(); assert.equal(await solde('Banque foyer'), '983 350 FCFA')
  })
  await test('Devises : sans taux, montants séparés ; avec taux, totaux convertis et datés', async () => {
    await tab('Comptes'); await p.getByRole('button', { name: 'Compte', exact: true }).click(); await fill('Nom du compte', 'Compte Canada'); await fill('Devise', 'CAD'); await fill('Solde d’ouverture', '1000,00'); await send('Enregistrer')
    await tab('Accueil'); await has('1 000,00 $ CA (sans taux)'); await has('Aucun taux XOF/CAD')
    await p.getByRole('button', { name: 'Réglages' }).click(); await p.getByRole('button', { name: '+ Taux' }).click(); await fill('1 dollar canadien', '410,25'); await fill('Source', 'Taux fictif de test'); await send('Enregistrer')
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
    await p.getByRole('button', { name: 'Réglages' }).click(); await p.getByRole('button', { name: '+ Catégorie' }).click(); await fill('Nom', 'Tontine'); await send('Enregistrer')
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
    await q.locator('.add').click(); await q.getByRole('button', { name: 'Dépense payée' }).click(); await q.locator('dialog [name=amount]').fill('800'); await q.locator('dialog [name=categoryId]').selectOption('cat-divers'); await q.locator('dialog [name=title]').fill('Onglet 2')
    await q.getByRole('button', { name: 'Enregistrer' }).click(); await q.getByText('modifié dans un autre onglet').waitFor(); await q.getByRole('button', { name: 'Enregistrer' }).click(); await q.locator('dialog').waitFor({ state: 'detached' })
    await q.locator('.tabs button', { hasText: 'Journal' }).click(); assert.equal(await q.locator('.line', { hasText: 'Onglet' }).count(), 2); await q.close(); await p.reload(); await unlock()
  })
  let before, file = path.join(os.tmpdir(), 'ffos-test.ffos')
  await test('I. Sauvegarde exportée, chiffrée, restaurée à l’identique sur un appareil neuf', async () => {
    await tab('Accueil'); await p.getByRole('button', { name: 'Réglages' }).click(); await p.getByRole('button', { name: 'Exporter', exact: true }).click(); await fill('Phrase secrète du fichier', FILE); await fill('Confirmer', FILE)
    const [d] = await Promise.all([p.waitForEvent('download'), dlg().getByRole('button', { name: 'Créer le fichier' }).click()]); await d.saveAs(file); assert(!fs.readFileSync(file, 'utf8').includes('SODECI'))
    await tab('Accueil'); before = await main(); await shot('5-accueil'); const [c2, p2] = await open(); const old = p; p = p2
    await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer' }).click(); await p.getByRole('button', { name: 'Réglages' }).click()
    await p.getByRole('button', { name: 'Restaurer', exact: true }).click(); await dlg().getByLabel('Fichier', { exact: true }).setInputFiles(file); await fill('Phrase secrète', FILE); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByText('Sauvegarde du').waitFor(); await send('Remplacer par cette sauvegarde')
    await tab('Accueil'); const clean = (s) => s.replace(/Aucune sauvegarde exportée depuis cet appareil ›/, '').replace(/\s+/g, ' '); assert.equal(clean(await main()), clean(before)); p = old; await c2.close()
  })
  await test('Verrouillage automatique après inactivité', async () => { await ctx.clock.fastForward(11 * 60_000); await p.getByRole('button', { name: 'Déverrouiller' }).waitFor(); await unlock() })
  await test('Passage au Canada : heure de Montréal, catégories ajoutées, comptes intacts', async () => {
    await p.getByRole('button', { name: 'Réglages' }).click(); await p.getByLabel('Contexte').selectOption('CA'); await p.getByText('Réglage enregistré').waitFor(); assert.equal(await p.getByLabel('Fuseau horaire').inputValue(), 'America/Toronto')
    assert.equal(await solde('Orange Money'), '35 000 FCFA'); await ctx.clock.setFixedTime(new Date('2027-01-01T01:30:00Z'))
    await p.reload(); await unlock(); await add('Dépense payée'); assert.equal(await dlg().locator('option', { hasText: 'Chauffage' }).count(), 1); assert.equal(await dlg().getByLabel('Date de la dépense').inputValue(), '2026-12-31'); await dlg().getByRole('button', { name: 'Fermer' }).click()
  })
  await test('J. Téléphone étroit (320 px) : aucun débordement, cibles tactiles suffisantes', async () => {
    await p.setViewportSize({ width: 320, height: 640 })
    for (const t of ['Accueil', 'Journal', 'Charges', 'Budget', 'Comptes', 'Bilan']) { await tab(t); const r = await p.evaluate(() => ({ w: document.documentElement.scrollWidth, small: [...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 40).map((b) => b.innerText) })); assert(r.w <= 320, `${t} déborde : ${r.w}px`); assert.deepEqual(r.small, [], t) }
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
    await p.getByRole('button', { name: 'Réglages' }).click(); await p.getByRole('button', { name: 'Restaurer', exact: true }).click(); await dlg().getByLabel('Fichier', { exact: true }).setInputFiles(file); await fill('Phrase secrète', FILE); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByText('Sauvegarde du').waitFor(); await send('Remplacer par cette sauvegarde')
    assert.equal(await solde('Orange Money'), '35 000 FCFA'); await p.getByRole('button', { name: 'Réglages' }).click(); await p.getByText('Copies automatiques (').click(); await p.locator('.line', { hasText: 'Avant restauration' }).first().click(); await fill('Phrase secrète', PASS); await dlg().getByRole('button', { name: 'Ouvrir la copie' }).click(); await dlg().getByRole('button', { name: 'Revenir à cette copie' }).waitFor(); await send('Revenir à cette copie')
    assert.equal(await solde('Orange Money'), '34 401 FCFA')
  })
  await test('Phrase secrète changée : l’ancienne ne fonctionne plus', async () => {
    const next = 'nouvelle phrase fictive'; await p.getByRole('button', { name: 'Réglages' }).click(); await p.getByRole('button', { name: 'Phrase secrète' }).click(); await fill('Phrase actuelle', PASS); await fill('Nouvelle phrase', next); await fill('Confirmer', next); await send('Changer')
    await p.getByRole('button', { name: 'Verrouiller' }).click(); await p.getByLabel('Phrase secrète').fill(PASS); await p.getByRole('button', { name: 'Déverrouiller' }).click(); await p.getByText('Phrase secrète incorrecte').waitFor(); await unlock(next); assert.equal(await solde('Orange Money'), '34 401 FCFA')
  })
  await test('Reprise d’une vraie sauvegarde .dk de l’ancienne application', async () => {
    const [c3, p3] = await open(); p = p3
    await p.getByLabel('Phrase secrète').fill(PASS); await p.getByLabel('Confirmer').fill(PASS); await p.getByRole('button', { name: 'Créer' }).click(); await p.getByRole('button', { name: /Reprendre une sauvegarde/ }).click(); await p.getByRole('button', { name: 'Restaurer', exact: true }).click()
    await dlg().getByLabel('Fichier', { exact: true }).setInputFiles(path.join(__dirname, '../fixtures/sauvegarde-v1-fictive.json')); await fill('Phrase secrète', 'sauvegarde-fictive'); await dlg().getByRole('button', { name: 'Ouvrir le fichier' }).click(); await dlg().getByRole('button', { name: 'Vérifier la reprise' }).click(); await dlg().getByText('sans écart').waitFor(); await shot('6-reprise'); await send('Remplacer par cette sauvegarde')
    assert.equal(await solde('Compte repris FCFA'), '422 500 FCFA'); assert.equal(await solde('Installation Canada'), '150 000 FCFA'); await c3.close()
  })
  await test('Aucune erreur JavaScript ni violation de la politique de sécurité', async () => assert.deepEqual(problems, []))
  await browser.close(); server.close()
  for (const r of results) console.log(r.join(' | '))
  const ko = results.filter((r) => r[0] === 'ÉCHOUÉ').length
  console.log(`${results.length - ko}/${results.length} réussis`); process.exit(ko ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
