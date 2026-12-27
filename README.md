# Douk Family

Application de gestion financière familiale en FCFA (XOF) et en dollars canadiens (CAD).

| Emplacement | Contenu |
|---|---|
| `index.html` | **L'application** (version 4.5), à l'adresse `https://ibrahimadoukoure.github.io/familledouk`. Cette adresse ne doit jamais changer |
| `lecture-*.bin`, `sw.js`, `manifest.webmanifest`, `icone-*.png` | Lecture des reçus, installation, hors connexion |
| `ancien.html` | Récupération des données de la version 1 |
| `v2/` | Copie de l'application pour les icônes installées avant l'adresse courte ; dans un navigateur, elle renvoie à l'adresse ci-dessus |
| `app/` | Code source et tests de la version 2 |
| `docs/` | Architecture et journal de développement |

**Ce dépôt est public.** N'y déposez jamais de sauvegarde (`.dk`, `.ffos`), d'export CSV ni de phrase secrète.

## Commandes

Node 22 ou plus récent, depuis `app/` :

```sh
npm ci
npm run dev      # développement
npm test         # tests unitaires
npm run build    # vérifie les types et produit la page à la racine
npm run e2e      # PART=1 à PART=7 permettent de lancer les sept parties en parallèle
                 # parcours navigateur sur le fichier construit (Playwright et Chromium requis)
```

### Fichier unique

`LECTURE=integree npx vite build --outDir /tmp/seul` place le module de lecture des reçus dans la page (environ 3 Mo), qui fonctionne alors ouverte comme un simple fichier.

### Budget partagé

L'adresse du serveur de synchronisation est lue dans `app/.env.production` à la construction et devient lisible dans la page. Sans adresse (`VITE_SYNC_URL= npm run build`), l'application est entièrement locale et la page interdit toute connexion. Le serveur ne fait pas partie de ce dépôt. `tests/e2e/partage.cjs` vérifie ce mode avec un serveur fictif ; `ROOT` désigne le dossier construit.

La racine est générée : modifier `app/src` ou `app/public`, puis relancer `npm run build` avant de committer. L'adresse du site ne change jamais : toute mise à jour remplace les fichiers en place.
