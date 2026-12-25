# Journal de développement

## État au 25 décembre 2026 : version 2.1, « Gestion Douk family »

Refonte de l'interface demandée par l'utilisateur, qui jugeait la 2.0 trop proche de l'application d'origine : menu latéral et barre de téléphone, tableau de bord avec courbe et graphiques, écrans Salaires, Projets, Devises et Catégories, calendrier, saisie en série, mise en route, mode découverte, installation et usage hors connexion.

| Fonction | Statut |
|---|---|
| Comptes, soldes d'ouverture, virements, rapprochement | TERMINÉE ET TESTÉE |
| Dépenses, factures, paiements partiels, correction, corbeille | TERMINÉE ET TESTÉE |
| Revenus encaissés et attendus, écran des salaires par personne | TERMINÉE ET TESTÉE |
| Graphiques interactifs reliés aux opérations | TERMINÉE ET TESTÉE |
| Mode découverte, mise en route guidée | TERMINÉE ET TESTÉE |
| Ouverture et saisie hors connexion | TERMINÉE ET TESTÉE dans Chromium ; installation sur un vrai téléphone NON TESTÉE |
| Catégories libres avec icône | TERMINÉE ET TESTÉE, choix d'icône non testé automatiquement |
| Charges récurrentes et charges à payer | TERMINÉE ET TESTÉE, calendrier compris |
| Budgets mensuels par catégorie, initial et révisé | TERMINÉE ET TESTÉE ; budgets par personne NON COMMENCÉS |
| Devises, taux manuel daté, convertisseur, change avec frais | TERMINÉE ET TESTÉE ; taux automatique NON COMMENCÉ |
| Contexte Côte d'Ivoire / Canada | TERMINÉE ET TESTÉE |
| Sauvegarde, restauration, reprise des fichiers `.dk` | TERMINÉE ET TESTÉE |
| Copies automatiques et retour arrière, changement de phrase secrète | TERMINÉE ET TESTÉE |
| Tableau de bord, journal filtrable, export CSV | TERMINÉE ET TESTÉE ; filtres par compte et par dates non testés à l'écran |
| Projets d'épargne, versements, simulation à trois scénarios | TERMINÉE ET TESTÉE |
| Placements | PARTIELLEMENT IMPLÉMENTÉE : capital versé seulement, sans risques ni valeur de marché |
| Bilans mensuel et annuel, impression | PARTIELLEMENT IMPLÉMENTÉE : sans Excel natif, impression non testée |
| Dettes, import CSV/Excel, justificatifs, notifications, assistant IA | NON COMMENCÉE |
| Synchronisation, comptes et droits individuels | NON COMMENCÉE, choix d'architecture à valider |

## Tests exécutés

- `npm test` : 45 réussis sur 45.
- `npm run e2e` : 41 parcours réussis sur 41, Chromium, écrans émulés de 390 et 320 px et ordinateur de 1 360 px, y compris les tests d'acceptation A à J.
- Non exécuté : Safari, Firefox, téléphones réels, lecteur d'écran.

Le fichier `app/tests/fixtures/sauvegarde-v1-fictive.json` a été exporté par le vrai code de la version 1, avec une identité et des montants fictifs.

## Décisions prises, réversibles

1. La version 2 vit dans un dossier séparé ; la version 1 reste la page d'accueil.
2. Stockage local chiffré d'abord ; la synchronisation viendra derrière la même interface.
3. Un budget par devise, comme dans la version 1. La vue commune se fait par consolidation.
4. Un projet est adossé à un compte d'épargne, pour que l'argent ne soit compté qu'une fois.
5. À la reprise, les opérations sans compte de la version 1 sont placées sur un « Compte repris » par devise.
6. Montants de budget réalisés à la date de paiement, et non à la date de facture.

## Problèmes connus

- Une saisie en cours est perdue si le verrouillage automatique survient (10 minutes par défaut, réglable).
- Modifier le montant d'une récurrence change aussi ses échéances passées non encore confirmées.
- Sur téléphone, ouvrir le fichier HTML reçu ne garantit pas la conservation des données : il faut l'adresse du site.

## Prochaine tâche

Valider l'adoption de la version 2 et l'architecture de partage, puis unité 2 : dettes, budgets par personne, import CSV.
