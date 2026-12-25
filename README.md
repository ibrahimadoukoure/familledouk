# Family Finance OS

Application de gestion financière familiale en FCFA (XOF) et en dollars canadiens (CAD).

| Emplacement | Contenu |
|---|---|
| `index.html` | Version 1, en service, inchangée |
| `v2/index.html` | Version 2 construite, un seul fichier autonome |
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
npm run e2e      # parcours navigateur sur le fichier construit (Playwright et Chromium requis)
```

`v2/` est généré : modifier `app/src`, puis relancer `npm run build` avant de committer.
