# Journal de développement

## 1er janvier 2027 : version 8.1.1, soldes d'un mois passé et vraie date de paie

- « Comptes » et l'accueil montraient les soldes du jour même avec un mois passé choisi. Ils montrent maintenant ceux du dernier jour de ce mois, avec la date.
- La mise en route proposait le 1er du mois comme jour de paie, et un salaire automatique est compté ce jour-là sans confirmation. « Comptes » le signale et « Changer la date » le corrige (`movePayday`, `upkeep.ts`) : une date à venir retire la paie jusqu'à ce jour, les mois passés ne bougent pas.
- Le foyer est payé en fin de mois, et aucune nouvelle paie n'est arrivée fin décembre (confirmé par l'utilisateur). Une seule fois, en janvier 2027 (`settings.paydayStart`), les salaires comptés d'office le 1er passent au 31, après une copie « Avant la correction des salaires ». Un salaire saisi, modifié ou déjà versé à l'épargne n'est pas touché.
- La mise en route propose le dernier jour du mois, plus le 1er.

Statut : TERMINÉE ET TESTÉE dans Chromium, données fictives (333 unitaires, 7 étapes `version811.cjs`, anciens parcours rejoués). Non exécutés : vrais téléphones, Safari, Firefox, serveur réel. Publication soumise à l'accord de l'utilisateur.

## 1er janvier 2027 : version 8.1, épargne et argent non utilisé séparés

Demande : voir l'épargne d'un côté et le budget non utilisé de l'autre.

- Cause : la Cagnotte est un compte de type épargne. Elle entrait dans le total épargné, les versements et l'objectif du mois.
- `isSaving` et `isUnused` (`defaults.ts`) la sortent de tous les calculs d'épargne. Elle a son montant sur l'accueil, « Épargne », « Comptes », « Mon mois », la vue détaillée, le rapport et le simulateur.
- La passer à l'épargne est un versement. La dépenser ne touche pas l'épargne.
- « Solde du mois » s'appelle maintenant « Reçu moins dépensé ».
- Aucune donnée modifiée, schéma 1, type du compte conservé pour les versions installées. Un rapport gardé avant la 8.1 se compare avec l'ancien calcul.

Statut : TERMINÉE ET TESTÉE dans Chromium, données fictives (327 unitaires, 7 étapes `version81.cjs`, anciens parcours rejoués). Non exécutés : vrais téléphones, Safari, Firefox, serveur réel. Publication soumise à l'accord de l'utilisateur.

## 1er janvier 2027 : version 8.0.1, eau minérale au budget partout où elle manque

Demande : 20 000 FCFA d'eau minérale dans tous les mois, décembre 2026 compris.

- Défauts trouvés : un budget modifié au même moment sur un autre téléphone pouvait remplacer celui de la mise à jour et emporter la ligne ; un poste archivé du même nom bloquait la mise à jour ; un budget créé en 8.0 à partir d'une liste ne recevait pas la ligne.
- `addMineral` (`water.ts`) : une seule fois (`settings.mineralStart`), mois en cours, mois préparés et décembre 2026. Un montant déjà choisi reste. Décembre reçoit la ligne même clôturé : paiements, versements et clôture inchangés, changement tracé, rapport refait.
- Si une fusion écarte le budget qui portait la ligne, la mise à jour repasse.

Statut : TERMINÉE ET TESTÉE dans Chromium, données fictives (322 unitaires, 6 étapes `eau.cjs`, anciens parcours rejoués). Non exécutés : vrais téléphones, serveur réel.

## 1er janvier 2027 : version 8.0, pilotage du mois, registre, épargne justifiée, rapprochement, simulateur, rapport

Publication soumise à l'accord explicite de l'utilisateur.

| Sujet | Résultat | Statut |
|---|---|---|
| SODECI et eau minérale | Deux lignes de 20 000 FCFA. L'ancienne ligne d'eau devient SODECI avec ses paiements. Mois passés et clôturés inchangés | TERMINÉE ET TESTÉE |
| Sous-total des cases cochées | Récapitulatif fixe en haut de « À cocher » : prévu coché, payé, reste à payer, pourcentage | TERMINÉE ET TESTÉE |
| Budget initial, révisé, réel | Chaque changement en cours de mois garde l'ancien montant, le nouveau, la date et le motif | TERMINÉE ET TESTÉE |
| Registre | Bénéficiaire, motif, source, mois budgétaire, référence du justificatif, filtres et 22 colonnes en CSV | TERMINÉE ET TESTÉE |
| Retraits d'épargne | Motif, catégorie, destination, avant et après, à reconstituer, part non dépensée. Retrait supérieur au solde refusé | TERMINÉE ET TESTÉE |
| Accueil | Quatre blocs, chaque montant ouvre les opérations correspondantes. Graphiques à la demande | TERMINÉE ET TESTÉE |
| Clôture | Mois clôturé protégé, réouverture avec motif, rapport figé | TERMINÉE ET TESTÉE |
| Rapprochement, simulateur, rapport, comparaison | Écrans « Comptes », « Simuler » et « Bilan » | TERMINÉE ET TESTÉE |
| Justificatif en pièce jointe | Une référence écrite seulement : des fichiers alourdiraient le budget chiffré partagé | PARTIELLEMENT IMPLÉMENTÉE |

Tests exécutés dans Chromium, données fictives : 316 unitaires, 103 parcours, 31 de la 7.1.1 vers la 8.0 (`version80.cjs`), 24 à plusieurs appareils et 6 entre 7.1.1 et 8.0 avec serveur fictif, 14 et 15 depuis la 5.0 et la 6.0. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel, impression sur papier.

Parcours adaptés parce que la demande change le comportement : motif exigé pour réviser un mois commencé et pour rouvrir un mois, relevé de compte séparé de l'ajustement.

## 28 décembre 2026 : version 7.1.1, un salaire reçu n'est plus attendu le même mois

Défaut : un salaire reçu mais non rattaché à son échéance (saisi avant le revenu régulier, ou lié à un revenu régulier archivé puis recréé) laissait cette échéance « attendue ». « Reste prévu après dépenses » et « Fin de mois estimée » le comptaient deux fois ; un revenu régulier recréé pouvait même être reçu une seconde fois à la date de paie. « Solde du mois » et « Bilan » n'étaient pas touchés.

Règle (`pending`, `src/domain/recurring.ts`) : une paie enregistrée honore une seule échéance de salaire de son mois, la plus proche, pour la même personne et la même devise. Une prime de moins de la moitié du salaire n'en honore aucune. Une seconde paie du mois et un second emploi restent attendus. Aucune donnée enregistrée n'est modifiée.

Statut : TERMINÉE ET TESTÉE dans Chromium (282 tests unitaires, 103 parcours, 24 à plusieurs appareils avec serveur fictif). Non exécutés : vrais téléphones, Safari, Firefox, serveur réel.

## 28 décembre 2026 : version 7.1, bilan du mois face au budget total

| Demande | Résultat | Statut |
|---|---|---|
| Voir à la clôture le reste total ou le dépassement | « Bilan » sur « Mon mois » : budget du mois, dépenses prévues, dépenses en plus, reste ou dépassement. Affiché avant et après la clôture | TERMINÉE ET TESTÉE |
| Déduire aussi les dépenses non prévues du budget total | Chaque dépense payée est déduite une seule fois du total des enveloppes du mois | TERMINÉE ET TESTÉE |
| Mois dépassé | Il pouvait seulement rester ouvert, car la clôture exigeait un versement dans la Cagnotte. Il se clôture maintenant sans versement, et peut être rouvert | TERMINÉE ET TESTÉE |

Reste du budget = total des enveloppes − toutes les dépenses payées du mois. « Encore à régler » est une information : ce montant n'est pas retiré du reste. Un reste consommé par un dépassement n'est pas reporté au mois suivant quand le mois est clôturé. La marque de clôture sans versement est le champ facultatif `closed` du budget ; un appareil en 7.0 ouvre ce budget mais voit le mois encore ouvert.

Tests : 277 unitaires, 103 parcours, 24 à plusieurs appareils et 6 entre 7.0 et 7.1 avec serveur fictif, 15 et 14 de mise à jour. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel.

## 28 décembre 2026 : version 7.0, dettes et tontines, relevé de compte, agenda, reprise d'un budget abîmé

| Sujet | Résultat | Statut |
|---|---|---|
| Dettes, prêts accordés, tontines | Écran « Dettes et tontines » : reste dû, échéances, avance et retard, pot, annulation d'un mouvement. Patrimoine net en tête | TERMINÉE ET TESTÉE |
| Budget abîmé | L'écran d'entrée propose la dernière copie saine et l'export du budget. Rien n'est effacé | TERMINÉE ET TESTÉE |
| Relevé de compte en CSV | « Opérations », « Importer un relevé » : colonnes devinées et modifiables, lignes déjà saisies écartées, virements internes. Lecture sur l'appareil | TERMINÉE ET TESTÉE sur relevés fictifs ; vrai relevé bancaire NON TESTÉ |
| Rappels hors de l'application | « Factures et échéances », « Agenda » : fichier `.ics` sur trois mois, sans montant par défaut | TERMINÉE ET TESTÉE jusqu'au fichier ; ouverture dans un vrai agenda : VÉRIFICATION MANUELLE NÉCESSAIRE |
| Qui a modifié | L'historique d'une fiche indique l'appareil, en budget partagé | TERMINÉE ET TESTÉE |
| Navigation | Menu du téléphone rangé en quatre groupes. Graphiques de « Mon mois » pliés sur téléphone | TERMINÉE ET TESTÉE |

Règles de calcul ajoutées :
- Emprunter n'est pas un revenu, rembourser n'est pas une dépense, cotiser non plus. Seuls les intérêts sont une dépense.
- « Fin de mois estimée » et « Reste prévu » déduisent les échéances de dettes et de tontines du mois. Sans dette, aucun résultat existant ne change.
- Un remboursement attendu d'un prêt accordé n'est jamais compté d'avance.

Limites : une enveloppe de budget qui servait déjà à une dette ou à une tontine serait réservée deux fois, il faut alors retirer l'une des deux. Un appareil resté en 6.0 garde les dettes mais n'en tient pas compte dans ses soldes avant sa mise à jour.

Tests : 270 unitaires, 102 parcours, 24 à plusieurs appareils et 6 entre une version 6.0 et une version 7.0 avec serveur fictif, 15 sur la mise à jour 6.0 vers 7.0, 14 sur le cahier de la 6.0, reprise de l'ancienne version. Les entrées 5.0 et 6.0 ci-dessous annoncent 103 parcours : le nombre exact est 102. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel.

## 28 décembre 2026 : version 6.0, nouveau design, espace d'épargne, salaires hors des cases, école corrigée par migration

| Demande | Résultat | Statut |
|---|---|---|
| École à 55 000 FCFA | Cause : l'ancien montant n'était écrit nulle part dans le code. Il vivait dans les données chiffrées de chaque appareil, qu'aucune publication ne pouvait changer. Une migration unique (`domain/school.ts`) corrige à l'ouverture le mois en cours et les suivants, quel que soit l'ancien montant | TERMINÉE ET TESTÉE |
| Salaires hors des cases à cocher | Absents de « Mon mois ». Réglage et suivi prévu/reçu dans « Salaires et revenus ». Les salaires réglés sont comptés au jour de paie | TERMINÉE ET TESTÉE |
| Retirer « Virements nets » | Retiré de tous les écrans courants et des réponses de l'assistant. Les virements restent dans l'historique | TERMINÉE ET TESTÉE |
| « Alimenter mon épargne » | Écran « Épargne » : tout le salaire ou une partie, montant libre, destination, date, note, confirmation, annulation, soldes, cumul, évolution, objectifs. Montants masqués à chaque ouverture | TERMINÉE ET TESTÉE |
| Aucun versement sans geste | L'ancienne mise à l'épargne automatique est arrêtée. Ses virements passés sont gardés | TERMINÉE ET TESTÉE |
| Refonte visuelle | Accueil, navigation, couleurs, police, modes clair et sombre, toutes les vues | TERMINÉE ET TESTÉE dans Chromium |

Règles de calcul modifiées :
- « Solde du mois » vaut revenus reçus moins dépenses payées. Les virements vers l'épargne n'en sont plus déduits.
- Un versement ne dépasse ni le reste du salaire, ni le plus petit solde du compte entre sa date et aujourd'hui.
- Un salaire supprimé ou baissé emmène ou réduit son versement ; le rétablir rétablit le versement.

Le masquage est visuel : il ne limite l'accès d'aucun membre du foyer.

Tests : 252 unitaires, 103 parcours, 24 à plusieurs appareils et 5 entre une version 5.0 et une version 6.0 avec serveur fictif, 14 sur le cahier du 28 décembre (mise à jour réelle depuis la 5.0 comprise), 7 de reprise de l'ancienne version. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel, clavier d'un vrai iPhone.

## 28 décembre 2026 : version 5.0, entrée débloquée, un seul bouton « Enregistrer », montants payés dans une liste

| Demande | Résultat | Statut |
|---|---|---|
| « Je n'arrive pas à me connecter » | Le serveur du foyer n'accepte que quatre appareils. L'écran de connexion propose maintenant « Déconnecter les autres et entrer ici », avec le code d'activation. Le budget partagé n'est pas modifié | TERMINÉE ET TESTÉE sur serveur fictif |
| Reprendre les saisies d'un autre écran | « Coller ma liste » lit aussi « payé » ou « reçu » : le montant devient le total du mois du poste. Recoller la même liste n'ajoute rien ; un total plus faible que l'existant n'est jamais choisi d'office | TERMINÉE ET TESTÉE |
| Retirer « Modifier le prévu » | Retiré. Le montant prévu se change à l'endroit où il est écrit | TERMINÉE ET TESTÉE |
| Un bouton en bas qui enregistre pour tous | Barre unique : « Enregistrer » pendant une saisie ; « Enregistrer pour tous » si le budget est resté sur l'appareil ou si un envoi attend. « Enregistré pour tout le foyer » n'est affiché qu'après la réponse du serveur | TERMINÉE ET TESTÉE sur serveur fictif |

Corrigé : un poste payé sans enveloppe comptait pour zéro lors d'une correction de son total. La réunion de deux budgets signale un poste déjà payé d'autant dans le mois.

Tests : 234 unitaires, 103 parcours, 24 à plusieurs appareils avec serveur fictif, 7 de reprise de l'ancienne version. Non exécutés : vrais téléphones (clavier compris), Safari, Firefox, serveur réel.

## 28 décembre 2026 : version 4.9, mises à jour automatiques, déconnexion de tous les autres appareils

| Demande | Résultat | Statut |
|---|---|---|
| Un téléphone affiche encore l'ancienne version | Une page laissée ouverte ne se rechargeait jamais. L'application lit `version.json` à l'ouverture, au retour sur la page, au retour du réseau et toutes les dix minutes. Sur l'écran d'entrée elle se recharge seule ; budget ouvert, elle propose « Mettre à jour » | TERMINÉE ET TESTÉE. Une page 4.8 ou antérieure encore ouverte doit être rechargée une dernière fois à la main |
| Déconnecter tous les appareils | « Appareils », « Déconnecter tous les autres appareils », sur l'appareil principal | TERMINÉE ET TESTÉE sur serveur fictif |
| Ne perdre aucune saisie | Une saisie enregistrée au moment même où l'appareil est déconnecté était refusée ; elle attend maintenant, chiffrée, et part à la reconnexion | TERMINÉE ET TESTÉE sur serveur fictif |

Tests : 228 unitaires, 102 parcours, 23 à deux ou trois appareils avec serveur fictif, 7 de reprise de l'ancienne version, passage 4.8 vers 4.9 puis 4.9 vers une version suivante avec le service hors connexion. Deux parcours lisaient l'écran trop tôt : corrigés, sans changement de l'application. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel.

## 28 décembre 2026 : version 4.8, partage visible, réunion de deux budgets, coin « Non utilisé », textes allégés

| Demande | Résultat | Statut |
|---|---|---|
| Les saisies d'un téléphone n'apparaissent pas sur l'autre | Trois défauts trouvés côté application : un appareil ayant un budget local l'ouvre en premier sans dire qu'il n'est pas partagé ; la mise à jour s'arrêtait tant qu'une case restait touchée ; une erreur du serveur s'affichait comme une simple coupure. Chaque écran dit maintenant si le budget est partagé, et pourquoi il ne l'est plus | TERMINÉE ET TESTÉE sur serveur fictif ; cause réelle chez l'utilisateur NON CONFIRMÉE |
| Ne perdre aucune saisie | « Partager » et « Réunir » ajoutent les saisies d'un budget local ou d'une sauvegarde au budget ouvert. Rien n'est remplacé, les doublons probables sont signalés et décochés, le budget d'origine reste sur l'appareil | TERMINÉE ET TESTÉE |
| Dépenses non utilisées réunies et comptées | Coin « Non utilisé » sur « Mon mois » : liste, total du mois, total de tous les mois, part mise dans la Cagnotte | TERMINÉE ET TESTÉE |
| Corriger un montant prévu | « Modifier le prévu » sous chaque poste : ce mois, les suivants, la charge récurrente et la facture due changent ensemble | TERMINÉE ET TESTÉE |
| Trop d'explications | Textes explicatifs retirés de tous les écrans, entrée comprise. Restent les avertissements qui évitent une perte et les sources des chiffres | TERMINÉE ET TESTÉE |

Règles : dans le coin, le mois en cours ne compte que ce qui est décidé (coché ou terminé) ; un mois passé compte tous ses restes, sauf une charge fixe jamais payée, affichée hors total. Un mois passé peut encore être coché « Non utilisée » ; ses montants restent figés.

Tests : 226 unitaires, 102 parcours, 21 à deux appareils avec serveur fictif, 7 de reprise de l'ancienne version. Coffre 4.3 et 4.7 ouvert par la 4.8 : données identiques. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel, vrais tickets.

## 27 décembre 2026 : version 4.7, salaires permanents, dépense non utilisée, catégories sur les photos

| Demande | Résultat | Statut |
|---|---|---|
| Deux salaires permanents chaque mois | Réglés une fois, comptés comme reçus le jour de la paie par défaut ; bloc « Revenus permanents » sur « Mon mois », avec activation d'un geste pour des salaires déjà réglés | TERMINÉE ET TESTÉE |
| Case « Non utilisée » | Sur chaque dépense prévue et non payée. Le montant n'est plus réservé, l'échéance n'est plus attendue, le reste va à la Cagnotte à la clôture. Réversible | TERMINÉE ET TESTÉE |
| Corriger une charge existante | « Coller ma liste » retrouve une charge par son intitulé ; la facture à venir et l'enveloppe changent ensemble | TERMINÉE ET TESTÉE |
| Distinguer les catégories sur une photo | Chaque article montre sa catégorie, modifiable ; liste de dépenses photographiée acceptée ; tout doute attend une validation | TERMINÉE ET TESTÉE sur images fabriquées ; vrais tickets NON TESTÉS |
| Ne garder que la dernière version | Copie complète de `v2/` et page `ancien.html` retirées ; la récupération des données de la version 1 est dans l'écran d'entrée ; chaque construction retire les fichiers périmés | TERMINÉE ET TESTÉE |

Règle modifiée : un article dont la catégorie n'a pas d'enveloppe n'est plus fondu dans les courses. Il est distingué, et le reçu attend une validation.

L'historique Git antérieur à cette version a été effacé à la demande de l'utilisateur, après remise d'une copie privée.

Non exécutés : vrais téléphones, Safari, Firefox, serveur réel, vrais tickets, photos manuscrites.

## 27 décembre 2026 : version 4.6, liste collée et total hors prévision

| Demande | Résultat | Statut |
|---|---|---|
| Suivre les deux salaires et les dépenses mensuelles | « Coller ma liste » (Mon mois) : la liste écrite est lue, chaque montant est montré face à celui déjà enregistré, l'utilisateur coche puis enregistre. Un poste absent de la liste ne change pas | TERMINÉE ET TESTÉE |
| Compter les dépassements avec les dépenses non prévues | Un seul total, avec les deux détails dessous. Une dépense non prévue qui fait déborder son enveloppe n'est comptée qu'une fois | TERMINÉE ET TESTÉE |
| Payer le mois avec le salaire de Madame | Dépenses du mois comparées aux revenus hors salaire épargné | TERMINÉE ET TESTÉE |
| Verser le budget non utilisé dans un compte séparé | Le mois passé non clôturé est proposé à la clôture sur le mois en cours | TERMINÉE ET TESTÉE |
| Conserver les données prévisionnelles | Coffre fictif créé par les pages 4.3 et 4.5 puis ouvert par la 4.6 : comptes, budgets à venir, salaires, charges, objectifs, opérations et réglages identiques | TERMINÉE ET TESTÉE |

Défaut corrigé, présent dans la 4.5 : dans « Montant réel », une frappe très rapide juste après l'arrivée dans la case (clavier, touche Tab) pouvait se mêler au montant proposé. Le montant proposé est maintenant affiché et sélectionné avant toute frappe.

Tests : 198 unitaires, 88 parcours, 16 à deux appareils avec serveur fictif. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel, vrais tickets.

## 27 décembre 2026 : version 4.5, montant réel et reçus rangés seuls

| Demande | Résultat | Statut |
|---|---|---|
| Saisir et valider une dépense plus élevée ou plus faible que prévu | Case « Montant réel » sur chaque ligne de « Mon mois », écart affiché avant validation, « C'est tout pour ce mois » pour terminer un poste moins cher, correction du total déjà validé | TERMINÉE ET TESTÉE |
| Une photo de reçu range la dépense dans son poste | Enregistrement automatique si total, poste, compte et date sont sûrs ; sinon la saisie attend, avec la raison. Le total doit être confirmé par le ticket (articles, espèces moins monnaie, total répété) ou par une seconde lecture de l'image. Ticket mélangé réparti si la somme des articles égale le total | TERMINÉE ET TESTÉE sur images fabriquées ; vrais tickets NON TESTÉS |
| Évolutif et contrôlable | Une correction sert d'exemple pour les reçus suivants ; Corriger et Annuler par poste ; case pour revenir à la validation systématique | TERMINÉE ET TESTÉE |

Essai de lecture sur 144 tickets fabriqués (trois polices, flou, inclinaison) : 107 rangés seuls, tous au bon montant ; 37 en attente. Avant la règle de confirmation, un montant faux sur 72 avait été rangé.

Tests : 187 unitaires, 85 parcours, 16 à deux appareils avec serveur fictif.

La lecture reste locale (Tesseract et classement par ressemblance) : aucun service d'IA externe, aucune photo envoyée. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel.

## 27 décembre 2026 : adresse courte

Demande : l'application reste à `https://ibrahimadoukoure.github.io/familledouk`, sans rien ajouter, quelles que soient les modifications. La construction est placée à la racine ; `v2/` garde une copie pour les icônes installées et renvoie les navigateurs à la racine ; la récupération de la version 1 passe dans `ancien.html`. L'identité d'appareil du budget partagé est reprise de l'ancien chemin. TERMINÉE ET TESTÉE en navigateur émulé.

## 27 décembre 2026 : version 4.4, salaire en épargne et Cagnotte

| Demande | Résultat | Statut |
|---|---|---|
| Le salaire de Monsieur va à l'épargne, celui de Madame paie le courant | Activation d'un bouton sur « Mon mois » ; un virement par salaire reçu à partir du mois d'activation | TERMINÉE ET TESTÉE |
| Clôturer un mois sans avoir tout dépensé | Les restes cochés, dépassements déduits, sont virés dans un compte « Cagnotte » ; le mois peut être rouvert | TERMINÉE ET TESTÉE |
| Voir les dépassements avec le non prévu | Détail « Au-delà du prévu » sous la dépense non prévue | TERMINÉE |

Tests : 171 unitaires, 84 parcours, 16 parcours à deux appareils avec serveur fictif. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel.

## 26 décembre 2026 : page de la version 1 remplacée (F14)

Accord explicite de l'utilisateur. La page racine renvoie vers l'application. Si l'appareil garde encore un budget de la version 1, elle propose d'en créer un fichier `.dk` chiffré, avec l'ancien mot de passe, que l'application sait restaurer. Elle n'efface et ne modifie rien dans le navigateur. L'historique du dépôt n'est pas réécrit : c'est une décision séparée.

Test : `node app/tests/e2e/ancienne.cjs`. TERMINÉE ET TESTÉE.

## 26 décembre 2026 : version 4.3, calendrier, salaires fixes et noms

| Demande | Résultat | Statut |
|---|---|---|
| Passage automatique au nouveau mois | L'écran suit le calendrier, application ouverte ou retrouvée après une absence | TERMINÉE ET TESTÉE |
| Salaires fixes chaque mois | Repris sans ressaisie, comptés dans le reste prévu ; réception automatique au choix de l'utilisateur, désactivée au départ | TERMINÉE ET TESTÉE |
| Noms des deux adultes | Nouveaux budgets et budgets existants, une seule fois | TERMINÉE ET TESTÉE |
| Adresse courte `/famillydouk` | Page de renvoi prête ; elle se place dans le dépôt du site principal | EN ATTENTE D'ACCÈS |

Tests : 168 unitaires, 85 parcours, 16 parcours à deux appareils avec serveur fictif, essais croisés avec les pages 3.1, 4.0 et 4.1. Non exécutés : vrais téléphones, Safari, Firefox, serveur réel.

## 26 décembre 2026 : version 4.2, corrections après l'audit de la 4.1

Demande : rapport d'audit, registre de contrôle et cahier J+15 fournis par l'utilisateur, sans message écrit. Lecture retenue : corriger la partie application du lot J+15, puis les points courts du lot J+30. Aucune mise en ligne n'est autorisée par le cahier.

| Constat | Sujet | Résultat | Statut |
|---|---|---|---|
| F01 | Facture hors enveloppe ignorée par la simulation | Reproduit, corrigé : −180 000 au lieu de « Possible » | TERMINÉE ET TESTÉE |
| F02 | Deux paiements simultanés sur une facture | Reproduit, corrigé : les deux restent (430 000) ; un dépassement ou un doublon possible demande un choix | TERMINÉE ET TESTÉE avec serveur fictif |
| F03 | Échéance en retard absente de la projection | Reproduit, corrigé : 152 400 | TERMINÉE ET TESTÉE |
| F04 | Appareil retiré, copie locale | L'application refuse désormais l'ouverture hors connexion dès que l'appareil a reçu le refus du serveur. Un appareil jamais reconnecté depuis son retrait ne peut pas le savoir | PARTIELLEMENT IMPLÉMENTÉE |
| F05 | Remboursement effacé par une ancienne version | Corrigé côté 4.2 : le champ disparu est rétabli et signalé. Le refus des anciennes versions demande le serveur | PARTIELLEMENT IMPLÉMENTÉE |
| F06 | Suppression contre modification | Reproduit, corrigé : la fiche reste active et les deux versions sont proposées | TERMINÉE ET TESTÉE avec serveur fictif |
| F07 | Question sur l'épargne | Reproduit, corrigé | TERMINÉE ET TESTÉE |
| F08 | Prévision à zéro sur données minces | Reproduit, corrigé : trois achats sur deux jours au moins par mois de référence | TERMINÉE ET TESTÉE |
| F09 | Devises non converties dans le dossier | Reproduit, corrigé | TERMINÉE ET TESTÉE |
| F10 | Question recopiée dans le dossier | Reproduit, corrigé : exclue sauf case cochée | TERMINÉE ET TESTÉE |
| F11 | Remboursement antérieur au paiement | Reproduit, corrigé : refusé | TERMINÉE ET TESTÉE |
| F12 | Nouveau tarif appliqué au passé | Reproduit, corrigé : date d'effet demandée | TERMINÉE ET TESTÉE |
| F13 | Reste dû d'un mois clos | Reproduit, corrigé : montant à la clôture et montant à ce jour | TERMINÉE ET TESTÉE |
| F14 | Page de la version 1 à la racine | Hors du périmètre autorisé : décision séparée de l'utilisateur, prise ensuite (voir plus haut) | TERMINÉE ET TESTÉE |
| F15 | Sauvegarde peu visible | Date de la dernière sauvegarde dans « Mon mois » et Réglages, reprise expliquée à la création | TERMINÉE ET TESTÉE |
| F16 | Message technique quand la place manque | Reproduit, corrigé : message clair, saisie conservée | TERMINÉE ET TESTÉE par panne simulée |
| F17, F25 | Contrôles du serveur, code d'activation | Code du serveur non fourni | BLOQUÉE |
| F18 | Coach avant la liste | Corrigé : premier poste visible sans défiler à 360 × 740 et 390 × 844 | TERMINÉE ET TESTÉE |
| F19, F20 | Noms accessibles, tableau défilant | Corrigé : axe-core 4.14.1 ne signale plus d'écart de nom ni de région non atteignable à 360, 390 et 1 366 px | TERMINÉE ET TESTÉE ; lecteur d'écran NON TESTÉ |
| F21 | Espaces irréguliers | Le montant compris est affiché après un collage | TERMINÉE ET TESTÉE |
| F22, F26 | Comparaisons, achat sans prix, plafond par jour | Reproduit, corrigé | TERMINÉE ET TESTÉE |
| F23 | Temps d'ouverture d'un gros historique | Non traité dans ce lot | NON COMMENCÉE |
| F24 | Nombre de parcours non reproductible | Chaque parcours affiche son résultat nommé | TERMINÉE ET TESTÉE |
| F27 | Nom de l'appareil et choix d'affichage en clair | Nom neutre conseillé, bouton d'effacement | TERMINÉE ET TESTÉE |
| F28 | Capacité, envoi du document entier | Étape J+60 du cahier | NON COMMENCÉE |

Règles de calcul modifiées : voir `docs/ARCHITECTURE.md`, « Version 4.2 ».

Tests : 152 unitaires, 82 parcours, 16 parcours à deux appareils avec serveur fictif, tous réussis ; essais croisés avec les pages 3.1, 4.0 et 4.1, ancienne page ouverte en même temps comprise. Non exécuté : téléphones réels, Safari, Firefox, vrai micro, lecteur d'écran, serveur réel.

## 26 décembre 2026 : version 4.1, Santé et modifications conservées

| Point | Statut |
|---|---|
| Santé à 65 000 FCFA par mois dans les dépenses prévues, une seule fois, sans remplacer un montant saisi | TERMINÉE ET TESTÉE |
| Enveloppe baissée ou retirée gardée le mois suivant, malgré la charge récurrente | TERMINÉE ET TESTÉE |
| Changement de budget reporté, au choix, sur les mois suivants déjà préparés | TERMINÉE ET TESTÉE |
| Compte utilisé, type et période du graphique retrouvés à la réouverture | TERMINÉE ET TESTÉE |
| Découverte : perte des modifications annoncée ; vrai budget créé avec les noms, catégories, réglages et montants prévus changés | TERMINÉE ET TESTÉE |
| Quitter la page pendant une saisie : confirmation du navigateur ; stockage durable demandé à chaque ouverture | TERMINÉE, effet réel dépendant du navigateur |

Audit : chaque bouton de chaque écran touché, sur trois mois et dans les deux devises. Trois défauts corrigés :
- écran vide après « Rythme » sur un mois à venir ou au retour du tableau ;
- une question facultative posée au navigateur avant la dictée faisait planter Chromium ;
- un écran en défaut masquait toute l'application : il affiche maintenant un message, et le menu reste utilisable.

Tests : 123 unitaires sur 123 ; 82 parcours sur 82 ; 13 parcours à deux appareils sur 13 (serveur fictif) ; 5 essais croisés avec les versions 3.1 et 4.0 sur 5. Non exécuté : Safari, Firefox, téléphones réels, vrai micro, serveur réel.

## 26 décembre 2026 : version 4.0, coach, prévision, reçus, dictée, coût de la vie

| Point | Statut |
|---|---|
| Coach de la semaine, conseils chiffrés, suivi des conseils traités | TERMINÉE ET TESTÉE |
| Prévision de fin de mois au rythme réel, avec fourchette et explication | TERMINÉE ET TESTÉE |
| Lecture des reçus sur l'appareil | TERMINÉE ET TESTÉE dans Chromium sur des reçus fictifs ; vrais reçus et vrais téléphones NON TESTÉS |
| Saisie vocale | TERMINÉE, testée avec une dictée simulée ; vrai micro NON TESTÉ |
| Coût de la vie, Côte d'Ivoire et Canada, sources datées | TERMINÉE ET TESTÉE ; pour la Côte d'Ivoire, seul le repère de l'alimentation a pu être sourcé |
| Assistant : plusieurs dépenses par phrase, questions suivies | TERMINÉE ET TESTÉE |
| Question complexe : dossier anonyme à copier | TERMINÉE ET TESTÉE |
| IA conversationnelle intégrée | NON COMMENCÉE : service payant et envoi de données à un tiers, accord requis |

Tests : 114 unitaires sur 114 ; 75 parcours sur 75 ; 13 parcours à deux appareils sur 13 (serveur fictif) ; 4 essais croisés avec la page 3.1 publiée sur 4 ; 9 images de reçus fictifs, droites, inclinées ou ombrées, lues sans erreur de montant ni de date. Non exécuté : Safari, Firefox, téléphones réels, vrai micro, papier thermique, serveur réel.

Défauts trouvés et corrigés pendant les essais : la colonne des prix d'un reçu pouvait être ignorée ; le suivi des conseils était refusé au contrôle des données dès le deuxième conseil traité ; « courses 85,25 » en FCFA était pris pour une question.

## 26 décembre 2026 : version 3.2, recommandations de l'utilisateur après inspection

| Point | Statut |
|---|---|
| Paiement dans une autre devise : dépenses calculées sur le montant réellement débité | TERMINÉE ET TESTÉE |
| Mon mois : liste et saisie avant les graphiques, montants de l'autre devise signalés, ligne refermée au changement de mois | TERMINÉE ET TESTÉE |
| Saisie hors ligne et fusion par fiche en mode partagé | TERMINÉE ET TESTÉE avec un serveur fictif ; serveur réel NON TESTÉ |
| Fenêtres intégrées, annulation depuis le message, milliers à la frappe, réglages avec bouton et état | TERMINÉE ET TESTÉE |
| Saisie rapide : plus d'apparence d'IA, précision conservée (« doliprane ») | TERMINÉE ET TESTÉE |
| Budget supprimable (mois en cours ou à venir), poste suivi par défaut, survol distinct, page sans `sw.js` | TERMINÉE ET TESTÉE |
| Remboursements liés à une dépense ; verrouillage en arrière-plan facultatif | TERMINÉE ET TESTÉE |
| Historique : allègement à la demande, au-delà d'un an | TERMINÉE ET TESTÉE |
| Compression gzip | PARTIELLEMENT IMPLÉMENTÉE : lecture seule, voir ARCHITECTURE |
| Dérivations de clé simultanées ; calculs mémorisés | TERMINÉE ET TESTÉE |
| Prêts, dettes et tontines | Fait en 7.0 |

Mesures : la dérivation PBKDF2 est déjà asynchrone et ne bloque pas l'écran (25 ms au plus sur un processeur ralenti quatre fois) ; un Web Worker n'apporterait rien. Budget fictif de 5 400 opérations : 2,9 Mo avant chiffrement.

Tests : 90 unitaires sur 90 ; 68 parcours sur 68 ; 13 parcours à deux appareils sur 13 (serveur fictif) ; 4 essais croisés entre la page 3.1 publiée et la 3.2 sur 4. Non exécuté : Safari, Firefox, téléphones réels, lecteur d'écran, serveur réel.

## 26 décembre 2026 : version 3.1, sources du taux CAD / FCFA

L'écran « Devises et taux » et le formulaire de taux ouvrent la page CAD vers XOF de XE, d'OANDA et de Wise, sites choisis par l'utilisateur. Le site ouvert devient la source du taux, daté du jour ; la valeur se saisit ou se colle, ligne entière comprise, et un taux lu dans l'autre sens est refusé. L'application ne lit pas ces pages : XE interdit l'extraction de ses données, et les trois services de données exigent une clé, qui ne doit pas figurer dans une page publique.

Tests : 62 unitaires sur 62, 54 parcours sur 54, 10 parcours du mode partagé sur 10 (serveur fictif).

## 26 décembre 2026 : version 3.0, « Douk Family »

L'utilisateur a fourni sa propre version améliorée et demandé un audit, un graphique impeccable et plus d'interactivité. Sa version sert de base : ses ajouts sont conservés, les défauts constatés sont corrigés.

| Fonction | Statut |
|---|---|
| Mon mois : liste à cocher, montant partiel, date, dépense non prévue, annulation, notes | TERMINÉE ET TESTÉE |
| Graphique « Évolution » : mois par mois, par poste, rythme du mois ; 3, 6 ou 12 mois ; accès aux opérations | TERMINÉE ET TESTÉE |
| Assistant local par règles (pas une IA) | TERMINÉE ET TESTÉE |
| Budget partagé entre appareils, récupération, consultation hors connexion | TERMINÉE ET TESTÉE avec un serveur fictif ; serveur réel NON TESTÉ |

Corrections : « 15.000 » saisi en FCFA vaut 15 000 ; un montant FCFA à décimales est refusé avec un message ; pas de prévision affichée sans budget ; cocher un poste règle sa facture ouverte au lieu d'ajouter une dépense ; plusieurs salaires du mois sont additionnés ; un paiement d'un mois passé peut être daté ; aucune enveloppe n'est modifiée à l'ouverture ; installation et usage hors connexion rétablis.

Tests : 59 unitaires sur 59 ; 53 parcours sur 53 (Chromium, téléphone et ordinateur émulés) ; 10 parcours du mode partagé sur 10 avec serveur fictif. Non exécuté : Safari, Firefox, téléphones réels, lecteur d'écran, serveur réel.

Décision de l'utilisateur, 26 décembre 2026 : publier avec le budget partagé. La page de `v2/` contient donc l'adresse du serveur. Un budget déjà tenu sur un appareil y reste proposé en premier. L'essai entre deux appareils avec le serveur réel reste à faire.

## 25 décembre 2026 : version 2.1, « Gestion Douk family »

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
| Dettes, import CSV, rappels par agenda | Faits en 7.0 |
| Justificatifs conservés, notifications de l'application, assistant IA | NON COMMENCÉE |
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
- Une saisie en cours est aussi perdue si l'application est fermée de force par le téléphone.
- Un appareil retiré du foyer et resté hors connexion depuis garde l'accès à sa copie chiffrée : changer le mot de passe du foyer en cas de perte.
- Une page 4.1 ou plus ancienne laissée ouverte sur un autre appareil garde l'ancienne règle de fusion : la recharger après une mise en ligne.
- Sur téléphone, ouvrir le fichier HTML reçu ne garantit pas la conservation des données : il faut l'adresse du site.

## Prochaine tâche

Essayer le budget partagé avec le serveur réel, puis unité 2 : dettes, budgets par personne, import CSV.
