/**
 * Place la construction à la racine du site : https://ibrahimadoukoure.github.io/familledouk
 * Le dépôt ne garde que la dernière version : tout fichier d'une publication précédente qui n'existe plus est retiré.
 */
import { cpSync, readdirSync, rmSync } from 'node:fs'
const dist = new URL('../dist/', import.meta.url), site = new URL('../../', import.meta.url), old = new URL('v2/', site)
const KEEP = ['.git', '.gitignore', 'README.md', 'app', 'docs', 'v2'], built = readdirSync(dist)
if (!built.includes('index.html')) throw new Error('Construction absente : rien n’est retiré.')
for (const f of readdirSync(site)) if (!KEEP.includes(f) && !built.includes(f)) { rmSync(new URL(f, site), { recursive: true }); console.log('Retiré : ' + f) }
for (const f of built) cpSync(new URL(f, dist), new URL(f, site))
// « v2/ » : simple passage vers la page courante, pour les icônes installées avant l'adresse courte.
rmSync(old, { recursive: true, force: true })
cpSync(new URL('v2/', import.meta.url), old, { recursive: true })
