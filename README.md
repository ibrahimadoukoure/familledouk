# Douk Family

Application de gestion financière familiale en FCFA (XOF) et en dollars canadiens (CAD).

| Emplacement | Contenu |
|---|---|
| `index.html` | Page de renvoi qui remplace la version 1 ; elle rend aussi, dans un fichier chiffré, les données de la version 1 restées sur un appareil |
| `v2/` | Version 4.3 construite : `index.html` est l'application ; `lecture-*.bin` est le module de lecture des reçus ; les autres fichiers servent à l'installation et au mode hors connexion |
| `app/` | Code source et tests de la version 2 |
| `docs/` | Architecture et journal de développement |

**Ce dépôt est public.** N'y déposez jamais de sauvegarde (`.dk`, `.ffos`), d'export CSV ni de phrase secrète.

## Commandes

Node 22 ou plus récent, depuis `app/` :

```sh
npm ci
npm run dev      # développement
npm test         # tests unitaires
npm run build    # vérifie les types et produit ../v2/index.html
npm run e2e      # PART=1 à PART=7 permettent de lancer les sept parties en parallèle
                 # parcours navigateur sur le fichier construit (Playwright et Chromium requis)
```

### Fichier unique

`LECTURE=integree npx vite build --outDir /tmp/seul` place le module de lecture des reçus dans la page (environ 3 Mo), qui fonctionne alors ouverte comme un simple fichier.

### Budget partagé

L'adresse du serveur de synchronisation est lue dans `app/.env.production` à la construction et devient lisible dans la page. Sans adresse (`VITE_SYNC_URL= npm run build`), l'application est entièrement locale et la page interdit toute connexion. Le serveur ne fait pas partie de ce dépôt. `tests/e2e/partage.cjs` vérifie ce mode avec un serveur fictif ; `ROOT` désigne le dossier construit.

`v2/` est généré : modifier `app/src`, puis relancer `npm run build` avant de committer.
