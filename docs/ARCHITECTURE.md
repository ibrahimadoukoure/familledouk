# Architecture de la version 2

Application locale par défaut : tout s'exécute dans le navigateur, rien n'est transmis. Un mode partagé facultatif échange un budget chiffré avec un serveur. React et TypeScript, construits par Vite en un seul fichier HTML.

```
app/src/domain/    calculs et règles, sans interface ni stockage
  money.ts         montants entiers, lecture, format, conversion exacte (BigInt)
  dates.ts         dates civiles et mois, « aujourd'hui » selon le fuseau
  types.ts         schéma des données
  engine.ts        soldes, flux, consolidation, indicateurs du mois, bilans, définitions
  recurring.ts     échéances calculées depuis les récurrences
  budget.ts        suivi, proposition et révision des budgets
  commands.ts      toute écriture : validation, identifiant, historique, corbeille
  check.ts         contrôle d'intégrité à l'ouverture et à la restauration
  legacy.ts        reprise des sauvegardes de la version 1
  quick.ts         « Mon mois » : cocher un poste, dépense non prévue, annulation
  receipt.ts       lecture du texte d'un reçu : total, date, articles, moyen de paiement
  scan.ts          reçu vers dépenses : poste, répartition, raisons d'attendre une validation
  series.ts        séries des graphiques
  assistant.ts     réponses et saisie guidée, par règles locales, sans service d'IA
  debts.ts         dettes, prêts, tontines : reste dû, échéances, mouvements
  networth.ts      patrimoine net
  statement.ts     relevé CSV : lecture, doublons, enregistrement
  ics.ts           échéances vers un agenda
  journal.ts, csv.ts
app/src/services/  crypto.ts (AES-GCM, PBKDF2), vault.ts (IndexedDB, copies, sauvegardes), cloud.ts (budget partagé, facultatif)
app/src/ui/        écrans, formulaires, graphiques SVG, réglages
app/public/        manifeste, icônes et service worker (réseau d'abord, fichiers de l'application seulement)
```

`domain` ne dépend ni de `services` ni de `ui`. Une synchronisation future remplacera ou complétera `vault.ts` sans toucher aux calculs.

## Schéma

| Collection | Rôle | Liens |
|---|---|---|
| `members` | Monsieur, Madame, Commun, autres | |
| `accounts` | Banque, espèces, Mobile Money, épargne, placement ; devise et solde d'ouverture daté | titulaire |
| `categories` | Dépenses et revenus, un niveau de sous-catégories | mère |
| `entries` | Dépense, facture ou revenu, avec sa liste de paiements | catégorie, personne, compte par paiement, récurrence |
| `recurring` | Modèles d'échéances | catégorie, personne, compte |
| `transfers` | Virement ou change : envoyé, frais, reçu, source et date du taux | deux comptes |
| `adjustments` | Écarts de rapprochement motivés | compte |
| `budgets` | Un par mois et par devise, montants initiaux et révisés | catégories |
| `goals` | Projet ou placement adossé à un compte d'épargne ou de placement | compte |
| `debts` | Dette, prêt accordé ou tontine, avec ses mouvements | compte par mouvement |
| `rates` | XOF pour 1 CAD, date, source | |

Chaque fiche porte un identifiant unique, ses dates et son historique. Une suppression pose `deletedAt`.

## Règles de calcul

- Un montant est un entier : franc pour XOF, cent pour CAD. Aucun flottant dans un calcul monétaire.
- Le statut d'une facture n'est pas stocké. Reste = montant − somme des paiements.
- Solde d'un compte = ouverture + encaissements − paiements + virements reçus − (virements émis + frais) + ajustements, jusqu'à la date voulue.
- Revenus et dépenses ne viennent que des paiements. Un virement, un change, une ouverture ou un ajustement n'en crée pas ; seuls les frais sont une dépense.
- Une échéance récurrente est calculée, jamais enregistrée d'office. Une même échéance ne peut être enregistrée qu'une fois.
- Un budget ne suit que les dépenses de sa devise. Un mois passé ne peut plus être modifié.
- Une conversion est arrondie au plus proche, une fois par sous-total de même taux. Sans taux, le montant est affiché à part.
- Les formules des indicateurs sont dans `DEFINITIONS` (`engine.ts`) et affichées dans l'application.

## Sécurité et données

- Chiffrement AES-GCM 256, clé dérivée de la phrase secrète par PBKDF2-SHA-256, 600 000 itérations. La phrase n'est stockée nulle part et ne peut pas être récupérée.
- Construite sans adresse de synchronisation, la page interdit toute connexion réseau ; construite avec, elle n'autorise que cette adresse. Elle interdit toujours tout script autre que celui du fichier.
- Chaque écriture vérifie la révision dans la même transaction, ce qui empêche deux onglets de s'écraser.
- Douze copies chiffrées au plus : une par jour de modification, et une avant chaque restauration.
- La phrase secrète protège l'accès à l'appareil. Elle ne distingue pas les membres du foyer : il n'y a pas encore de comptes ni de droits individuels.

## Retour arrière

La version 1 n'est pas modifiée et garde son propre stockage (`localStorage`). La version 2 utilise une base IndexedDB séparée. Revenir en arrière consiste à rouvrir l'ancienne adresse ; les opérations saisies entre-temps dans la version 2 n'y seront pas.

## Version 2.1

- Le nom affiché est « Gestion Douk family ». La base `family-finance-os` et l'extension `.ffos` gardent leur nom : les données et sauvegardes de la 2.0 restent lisibles.
- `domain/series.ts` calcule la courbe de trésorerie ; son dernier point du mois courant égale l'indicateur « Fin de mois estimée » (testé).
- Le mode découverte utilise `DemoSession`, en mémoire : aucune écriture dans le coffre.
- Le manifeste et le service worker ne sont activés que sur un site ; un fichier ouvert localement s'en passe.

## Version 3.0

- Base : la version « Douk Family » fournie par l'utilisateur. Ses ajouts (Mon mois, liste à cocher, dépense non prévue, notes, assistant, budget partagé, entrée illustrée) sont repris dans la structure en couches.
- Cocher un poste règle d'abord ses factures ouvertes, puis ses échéances prévues, puis crée le reste. Les écritures d'un même geste portent la même marque `quick`, ce qui permet de l'annuler en une fois.
- `ui/explorer.tsx` : graphique « Évolution » en SVG, trois lectures (mois, poste, rythme), à la souris, au doigt et au clavier, avec tableau équivalent. Ses totaux viennent du moteur, sans recalcul propre à l'écran.
- `CloudSession` et `OfflineSession` respectent l'interface `Store` de `vault.ts`. Le budget est chiffré avant l'envoi ; un conflit de révision est refusé. Hors connexion, voir « Version 3.2 ».
- `demo.ts` contient uniquement des données fictives.

## Version 3.2

### Règles de calcul modifiées
- Paiement depuis un compte d'une autre devise : les totaux exprimés dans la devise de ce compte prennent le montant réellement débité (`accountAmount`, porté par `Flow.real`), sans passer par le taux de référence. Les budgets restent tenus dans la devise de la facture.
- Remboursement (`Entry.refunds`, facultatif) : dépense négative à la date de réception. Il réduit les dépenses et l'enveloppe, recrédite le compte et n'est jamais un revenu. Le total remboursé ne dépasse pas le total payé.

### Mode partagé
- `domain/merge.ts` fusionne trois versions (base commune, locale, serveur) fiche par fiche. Modification des deux côtés : la plus récente l'emporte, l'autre va dans l'historique et le foyer est averti. Même échéance ou même budget saisi deux fois : un seul compte. Le résultat passe par `checkDoc` ; en cas d'incohérence, rien n'est écrit et l'utilisateur reprend sa saisie.
- `services/cloud.ts` : sans réponse du serveur, le budget modifié et sa base sont gardés chiffrés dans `douk-partage` (magasin `derniere`, clés `attente:<sel>:<session>`). L'envoi reprend au retour du réseau. Renvoyer une saisie déjà reçue n'ajoute rien, car la fusion se fait par identifiant.
- Application ouverte sans réseau : la saisie est possible ; l'envoi attend une connexion avec l'identifiant et le mot de passe.
- Une restauration de sauvegarde remplace tout : elle n'est ni fusionnée ni mise en attente.

### Compatibilité
- Schéma 1 et format de coffre inchangés. Champs ajoutés, tous facultatifs : `refunds`, `lockOnHide`.
- La version 3.1 ouvre un budget écrit en 3.2, mais ignore les remboursements et les retire d'une dépense qu'elle modifie. Mettre tous les appareils à jour avant d'en saisir.
- Lecture d'un contenu compressé (gzip) acceptée ; l'écriture compressée attend que tous les appareils soient en 3.2 ou plus.

### Interface
- `ui/ask.tsx` remplace les boîtes du navigateur. Les suppressions s'annulent depuis le message affiché.
- `ui/amount.tsx` sépare les milliers à la frappe ; `parseAmount` reste seul juge de la valeur.
- Les flux, mouvements et taux triés sont calculés une fois par document (`once` dans `engine.ts`) : un document ne doit jamais être modifié sur place.
- `connect-src` autorise le site lui-même, pour vérifier que `sw.js` existe avant de l'enregistrer.

## Version 4.0

### Calculs (tous locaux, règles fixes)
- `domain/forecast.ts`, fin de mois : payé + charges connues non réglées (factures, récurrences, enveloppes fixes sans facture) + dépenses courantes à venir. Ces dernières viennent des mêmes jours des mois passés (deux mois au moins), corrigées par le rythme du mois en cours, borné entre la moitié et le double. Sans historique, le rythme du mois est prolongé dès cinq jours et trois achats ; sinon aucune prévision n'est affichée. Les achats exceptionnels ne sont pas prolongés.
- `domain/coach.ts` : conseils de la semaine (du lundi au dimanche), chacun avec le calcul qui le justifie. Les conseils traités sont gardés dans `settings.coach` (facultatif).
- `domain/assistant.ts`, `spoken.ts`, `classify.ts` : phrase vers dépenses à vérifier ou réponse chiffrée. Le poste est proposé d'après les mots connus et les saisies passées ; en cas de doute il reste vide. Rien n'est enregistré sans validation.
- `domain/living.ts` : repères publiés, avec source, période et date de relevé. À relire une fois par an ; l'écran signale les repères de plus d'un an. La parité de pouvoir d'achat n'est jamais utilisée comme taux de change.

### Appareil
- `services/ocr.ts` : lecture des reçus par Tesseract (WebAssembly, français), dans un Web Worker. La photo n'est ni envoyée ni conservée. Le module (2 Mo) est chargé à la première photo, puis gardé hors connexion. La politique de sécurité autorise pour cela `wasm-unsafe-eval` et les workers `blob:`.
- `services/voice.ts` : dictée du navigateur. Selon l'appareil, la voix peut être transcrite par le service du navigateur ; l'accord est demandé avant la première dictée. Le bouton n'apparaît pas si le navigateur ne propose pas la dictée.
- `domain/dossier.ts` : résumé anonyme pour une question ouverte. L'application ne l'envoie pas ; l'utilisateur le copie.

### IA intégrée : non construite
Une conversation intégrée suppose un service payant, un relais serveur qui garde la clé hors de la page, et l'accord du foyer pour transmettre des données financières.

### Licences ajoutées
tesseract.js et tesseract.js-core (Apache-2.0), données `@tesseract.js-data/fra` (voir `package-lock.json`).

## Version 4.1
- `domain/start.ts` : `addHealth` ajoute la Santé (65 000 FCFA) aux budgets FCFA du mois en cours et suivants qui n'ont ni ce poste ni une de ses sous-catégories, puis pose `settings.healthStart` ; elle n'est ensuite plus jamais ajoutée. Les mois passés restent figés.
- `proposeBudget` : la dernière enveloppe révisée l'emporte. Une charge récurrente ne la relève que si elle est nouvelle, si son montant a changé depuis, ou si elle pèse plus ce mois-ci.
- `carryForward` reporte les seuls postes modifiés sur les mois déjà préparés.
- `services/remember.ts` : choix d'affichage propres à l'appareil, sans aucun montant.
- `fromDemo` ne reprend de la découverte que des choix de l'utilisateur, jamais un compte, un revenu ou une opération fictifs.

## Version 4.4

- `domain/pots.ts` : `settings.autoSave` crée un virement par paiement de salaire (`ep-<paiement>`) ; la clôture est un virement `cloture-<mois>` vers `acc-cagnotte`, avec `released` (postes libérés). Identifiants fixes : deux appareils ne créent pas de doublon.
- « Reste prévu » retire le salaire à épargner non encore reçu et ne réserve plus les postes libérés ; `proposeBudget` ne les reporte pas.
- Schéma 1 inchangé, champs facultatifs.

## Version 4.3

- **Mois courant** (`main.tsx`) : la date est relue toutes les 30 s et au retour sur l'application. Au changement de mois, l'écran suit, sauf pendant une saisie (il attend) ou si un autre mois a été ouvert exprès.
- **`domain/upkeep.ts`** réunit les mises à jour faites sans saisie : Santé, noms de départ, revenus à recevoir. Elles sont idempotentes, annoncées à l'écran si elles touchent un montant, et n'ont lieu ni hors connexion ni dans la découverte.
- **Revenu reçu automatiquement** : `Recurring.auto` est la date d'activation, posée seulement par l'utilisateur. À chaque échéance atteinte depuis cette date, un encaissement daté du jour de paie est créé. Sans cette case, l'échéance reste « attendue » jusqu'à confirmation. Une échéance annulée, ignorée ou déjà enregistrée n'est pas recréée ; si un revenu du même poste et de la même personne a été saisi à la main dans le mois, elle reste à confirmer.
- **Règle de calcul modifiée** : les revenus retenus dans « Reste prévu » sont le plus élevé entre ceux du budget et la somme des revenus encaissés et réguliers encore attendus du mois. Auparavant, un salaire régulier absent du budget n'était compté qu'une fois encaissé. Un mois passé ne compte que l'encaissé.
- **Noms** : `settings.namesStart` garantit que « Monsieur » et « Madame » ne sont remplacés qu'une fois. Un nom personnalisé est laissé tel quel, comme les intitulés des opérations passées.
- **Adresse courte** `/famillydouk` : page de renvoi dans le dépôt du site principal vers `/familledouk/v2/`. L'application reste à un seul endroit, donc budgets, appareils et icônes installées ne changent pas.

## Version 4.2

### Règles de calcul modifiées
- **Charges dues** (`domain/commitments.ts`) : un seul inventaire des factures ouvertes et des échéances non confirmées, retards compris, sert à « Mon mois », à la prévision, au coach, à l'assistant et au dossier.
- **Reste prévu** = revenus retenus − dépenses payées − enveloppes ouvertes − charges dues non couvertes + virements nets. Pour chaque poste, on réserve le plus élevé entre le reste de l'enveloppe et le dû. Une facture sans enveloppe est réservée en entier.
- **Simulation** : si l'enveloppe prévoyait peut-être autre chose que ses factures ouvertes et que cela changerait la réponse, elle dit « À vérifier » au lieu de « Possible ».
- **Prévision de fin de mois** : les échéances en retard d'un mois précédent sont comptées. Un mois passé ne sert de référence qu'avec trois achats courants sur deux jours au moins.
- **Tarif d'une récurrence** : `former` garde les anciens montants avec leur date de fin ; `amountAt` donne le montant d'une échéance.
- **Mois clos** : `unpaidAtClose` recalcule le reste dû au dernier jour, d'après les dates de paiement.
- Un remboursement ne peut pas précéder le premier paiement.

### Fusion entre appareils (`domain/merge.ts`)
Fusion champ par champ des opérations, virements, ajustements et comptes. Les paiements et remboursements sont réunis par identifiant. Un montant différent des deux côtés, un total payé supérieur au dû, deux versements identiques ou une suppression contre une modification créent un désaccord (`dispute`) : les deux versions sont gardées jusqu'au choix du foyer (`domain/disputes.ts`). Un libellé suit la version la plus récente.

### Compatibilité
`former` et `dispute` sont facultatifs : les pages 3.1 à 4.1 ouvrent toujours le budget. `keepNewer` rétablit `refunds`, `former` et `dispute` si une ancienne page les a retirés. Refuser l'écriture des anciennes pages demanderait un contrôle du serveur.

### Appareil
Un refus du serveur pose un repère local qui empêche l'ouverture hors connexion jusqu'à une nouvelle connexion acceptée. Les saisies en attente ne sont pas effacées. Ce repère ne protège pas contre une personne capable de modifier le stockage du navigateur : seul le mot de passe protège la copie.

## Version 4.7

- `Budget.unused` : postes cochés « Non utilisée ». `domain/unused.ts` décide si la marque vaut (aucun paiement dans le mois), et `pending` écarte alors les échéances du poste. `quickPay` retire la marque.
- `Recurring.auto` est proposé par défaut pour un salaire. `autoSalaries` l'active pour ceux déjà réglés, à partir du jour même : une paie passée reste à confirmer.
- `planReceipt` rend `articles`, le détail par article ; `partsOf` les regroupe par poste. `ui/sort.tsx` les fait classer avant l'enregistrement.
- `scripts/v2/` : passage qui charge la page courante sans quitter `/v2/`, car une icône installée peut avoir son propre espace de stockage.

## Version 4.6

- `domain/pastelist.ts` : `readList` lit une liste sans rien écrire et rend à part ce qu'elle ne comprend pas ; `applyList` n'enregistre que les lignes choisies. Un salaire déjà réglé change à partir du mois en cours (`changeAmount`), les mois déjà préparés suivent (`carryForward`).
- `beyondPlan` (`domain/quick.ts`) : total hors prévision = dépenses non prévues + dépassements d'enveloppe, moins la part de ces dépassements déjà comptée comme non prévue + dépenses sans enveloppe.
- `coverage` et `awaitingClosure` (`domain/pots.ts`) : lectures seules. La première compare les dépenses prévues, ou déjà plus élevées, aux revenus hors salaire épargné. La seconde propose le mois précédent à la clôture s'il a un budget, des dépenses et un reste.
- Le montant proposé dans « Montant réel » s'affiche dans le geste même (`flushSync`) : ne pas le différer.

## Version 4.5

- `quickReal` fixe le montant réel d'un poste, en total ou en plus. Un paiement marqué `final` termine le poste : son reste n'est plus réservé. La facture touchée est soldée à ce montant ; `billed` garde le montant d'origine, rétabli par une annulation. Une autre facture encore due empêche de tenir le poste pour terminé.
- `planReceipt` nomme chaque doute (`doubts`). Liste vide : le reçu est enregistré seul, chaque part avec sa marque `quick`. `savePart` remplace une part en une seule écriture.

## Version 4.8

- `domain/reunite.ts` : `compare` liste ce qu'un autre budget a en plus, `reunite` ajoute les saisies choisies. Mêmes identifiants : seuls les paiements manquants sont repris. Fiche déjà présente ailleurs : identifiant suffixé `-r`, donc rejouer la réunion n'ajoute rien. Les virements automatiques (`ep-`, `cloture-`) ne sont jamais repris.
- `leftover` / `markJoined` (`vault.ts`) : le budget local est proposé à la réunion tant que sa révision n'a pas été vue. Il n'est jamais effacé.
- `CloudSession.save` garde la saisie chiffrée avant l'envoi. `ServerError` distingue un refus du serveur d'une coupure ; dans les deux cas la saisie attend.
- `domain/unspent.ts` calcule le coin « Non utilisé » avec les mêmes restes que la clôture. `domain/plan.ts` change un montant prévu en s'appuyant sur `applyList`.

## Version 4.9

- `services/update.ts` : compare `version.json` (écrit à la construction depuis `package.json`, seul endroit où le numéro se change) à la version chargée. Une seule tentative de rechargement automatique par version (`sessionStorage`, clé `dk-maj`), jamais si quelque chose a été tapé ni si un budget est ouvert.
- `sw.js` demande la page sans passer par le cache du navigateur.
- `CloudSession.removeOthers` : envoie ce qui attend, puis retire chaque autre appareil. Un refus 401 laisse la saisie en attente au lieu de l'annuler.

## Version 5.0

- `ui/savebar.tsx` : barre du bas, au-dessus du clavier (`visualViewport`). La saisie en cours passe devant l'état du partage.
- `domain/pastelist.ts` : `paid` (total du mois, payé ou reçu) séparé de `rows` (prévu). `applyPaid` passe par `quickReal`. `paidOn` (quick.ts) compte aussi un poste sans enveloppe.
- `FullHouseError` (cloud.ts) : limite de quatre appareils imposée par le serveur, hors de ce dépôt.

## Version 6.0

- `domain/savings.ts` : versements volontaires vers l'épargne. Un salaire versé en entier donne un virement dont l'identifiant vient du salaire (`ep-…`) : deux appareils qui le versent écrivent la même fiche. Un versement partiel porte la marque du geste (`epv-…`). `followSalaries` remplace l'ancienne mise de côté automatique et ne crée jamais de versement.
- `domain/school.ts` : migration unique du montant scolaire, marquée par `settings.schoolStart`, limitée aux budgets créés avant le 31 décembre 2026.
- `settings.salaryStart` : passage unique des salaires réglés à la réception automatique. Un choix contraire fait ensuite est respecté.
- `domain/mask.ts`, `ui/secret.tsx` : masquage à l'écran. `hidden` vaut vrai à chaque ouverture et n'est jamais enregistré.
- `services/theme.ts` : Automatique, Clair, Sombre (`data-theme`). Les couleurs passent par les jetons de `styles.css`.
- `ui/dashboard.tsx` (écran d'entrée) et `ui/savings.tsx`.
- Un appareil resté en 5.0 garde les nouveaux champs : vérifié par `tests/e2e/mixte.cjs`. `tests/e2e/version60.cjs` rejoue la mise à jour depuis la version précédente (`ANCIEN` = son dossier).

## Version 7.0

- `debts` est une collection à part et le schéma garde le numéro 1. Un type de compte nouveau aurait empêché une version 6.0 d'ouvrir le budget ; une collection inconnue, elle, y est conservée sans être lue.
- Les mouvements d'une dette passent par `allMovements` : soldes, courbe et rapprochement les voient. Revenus et dépenses ne les voient pas.
- Deux remboursements saisis sur deux appareils sont réunis. S'ils dépassent ensemble le reste dû, les deux versions sont gardées et le foyer choisit.
- `checkOrRescue` (`services/vault.ts`) remplace le refus d'ouverture par `DamagedError`, qui porte la dernière copie saine et l'export. La version abîmée rejoint les copies automatiques.
- L'identifiant d'une ligne de relevé dépend du compte, de la date, du montant et du libellé : relire un relevé, même sur un autre appareil, n'ajoute rien.
- Retour arrière : republier le commit de la version 6.0. Les données restent lisibles ; les dettes sont gardées mais n'entrent plus dans les soldes.

## Version 8.0

Schéma toujours 1 : seuls des champs et collections facultatifs s'ajoutent. Un appareil en 7.1.1 continue d'ouvrir le budget.

- `water.ts` : migration SODECI et eau minérale, une seule fois (`settings.waterStart`), après la copie automatique « Avant la mise à jour 8.0 ».
- `pilot.ts` : source unique des montants de l'accueil, de la ligne de budget et du rapport.
- `withdrawals.ts` : retraits, utilisations, reconstitutions et objectif mensuel d'épargne.
- `checks.ts` : relevés de soldes réels. Un écart n'écrit jamais de dépense ; seul un ajustement voulu et motivé corrige un compte.
- `afford.ts` : simulation pure, sans écriture. `review.ts` : comparaisons. `insights.ts` : constats chiffrés. `report.ts` : rapport, figé à la clôture (`bilan-<mois>`).

Règles de calcul :
- Budget non consommé = révisé − réel. Écart = réel − prévu. Argent libre = comptes courants − engagements ouverts. Revenus attendus et épargne n'y entrent pas.
- Le budget initial suit le révisé tant que le mois n'a pas commencé. Un poste ajouté en cours de mois a un initial nul : il apparaît dans le révisé et dans les changements.
- Un retrait d'épargne est un virement. La dépense reliée compte une fois. Payée directement depuis une épargne, elle compte comme retrait et comme dépense, sans double débit.
- Une reconstitution est un versement : elle entre dans l'épargne nette du mois.
- 8.0.1 : `settings.mineralStart` marque l'ajout unique de l'eau minérale. Seule cette mise à jour écrit dans un budget passé, celui de décembre 2026.
- 8.1 : la Cagnotte (`acc-cagnotte`) garde le type `epargne`, mais n'est jamais de l'épargne. Tester `isSaving` ou `isUnused`, jamais `type === 'epargne'`, sauf pour les contrôles communs (solde négatif, rapprochement).
- 8.1.1 : `movePayday` ne modifie jamais le début d'une règle qui a des échéances. L'ancienne est archivée ou arrêtée, une nouvelle `<id>-<date>` prend la suite.
