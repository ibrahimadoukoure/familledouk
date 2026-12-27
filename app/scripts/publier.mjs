/** Place la construction à la racine du site : https://ibrahimadoukoure.github.io/familledouk */
import { cpSync, readdirSync } from 'node:fs'
const dist = new URL('../dist/', import.meta.url), site = new URL('../../', import.meta.url)
for (const f of readdirSync(dist)) {
  cpSync(new URL(f, dist), new URL(f, site))
  // Même application dans « v2/ » pour les icônes installées avant l'adresse courte.
  if (f !== 'ancien.html') cpSync(new URL(f, dist), new URL('v2/' + f, site))
}
