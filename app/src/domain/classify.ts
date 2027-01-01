/**
 * Reconnaissance du poste d'une dépense, sur l'appareil : mots courants, noms des catégories et dépenses déjà saisies.
 * Chaque exemple est décrit par ses mots et leurs suites de trois lettres, pondérés par leur rareté. Une ressemblance trop faible
 * ou trop partagée ne désigne aucun poste : l'écran demande alors lequel choisir.
 */
import { live } from './engine'
import type { Category, Doc } from './types'

export const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const STOP = new Set('le les la des de aux au un une en du et je mes mon ma nos notre pour par sur ai hier ce chez paye payer payes achete acheter achat depense depenses avec dans est que qui combien reste nous on plus moins mois dernier quoi budget franc francs fcfa cfa cad xof mille ajoute ajouter moi pas fait fais ete encore dollar dollars euro'.split(' '))
export const terms = (s: string) => norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w)).map((w) => (w.length > 4 ? w.replace(/[sx]$/, '') : w))

/** Mots courants en Côte d'Ivoire et au Canada, par identifiant de catégorie. Une barre sépare deux exemples. */
const EXAMPLES: Record<string, string> = {
  transport: 'taxi|gbaka|woro woro taxi compteur|yango|uber|vtc trajet course yango|bus sotra car abidjan|metro autobus opus presto|peage autoroute|parking stationnement',
  alimentation: 'courses|nourriture|repas|supermarche|superette|hypermarche|epicerie|boutique alimentation|carrefour auchan bonprix super u|epicerie provisions lait huile|pain riz poisson viande|poulet|boulangerie|walmart costco maxi metro iga|provigo loblaws no frills superstore|prosuma sococe cdci|king cash leader price casino|cap sud cap nord supermarche|citydia u express|patisserie viennoiserie|riz parfume|huile tournesol|lait poudre concentre|sucre farine sel|sardine tomate concentree|biscuit yaourt fromage beurre|jus boisson eau minerale|spaghetti couscous|oeuf attieke mayonnaise',
  marche: 'marche|vivriers legumes condiments|marche de gros|attieke banane igname tomate',
  pharmacie: 'pharmacie|medicament|sirop toux|comprime gelule|efferalgan spasfon amoxicilline|vitamine|pansement|doliprane paracetamol|ordonnance medicaments|parapharmacie|jean coutu pharmaprix shoppers', consultations: 'consultation pediatre dentiste medecin|docteur|clinique', examens: 'bilan sanguin laboratoire analyse|radio echographie scanner', sante: 'soin|hopital|hospitalisation|clinique|medecin',
  electricite: 'electricite|courant|lumiere|cie|facture cie courant|recharge compteur cie', eau: 'eau|sodeci|facture sodeci eau', 'eau-minerale': 'eau minerale|eau minerale bouteille|eau en bouteille|bonbonne eau minerale|pack bouteilles eau', logement: 'loyer|maison|bail|appartement', internet: 'internet|wifi|fibre|box orange fibre|connexion internet',
  telephone: 'telephone|forfait|credit appel data forfait|recharge telephone|unites', education: 'ecole|scolarite|cours|cantine|fournitures scolaires|garderie|librairie papeterie|cahier stylo', ecole: 'ecole|scolarite', famille: 'parents|famille|soutien parents maman papa|aide famille village',
  loisirs: 'loisirs|sortie|restaurant|maquis|cinema|sortie restaurant maquis|netflix canal abonnement|fast food burger pizza', carburant: 'carburant|essence|gasoil|plein station|station service total shell petroci|totalenergies|sans plomb', menage: 'menagere|nounou|aide menagere|bonne domestique',
  entretien: 'savon lessive|javel detergent|eponge balai serpilliere|papier toilette mouchoir|insecticide desodorisant|liquide vaisselle|omo ariel',
  reparations: 'reparation|quincaillerie|garage|mecanicien|plombier|entretien voiture vidange', habillement: 'vetement|chaussure|tailleur|pagne couture|habit', religion: 'offrande|dime|quete|eglise|mosquee|zakat|aumone', 'ca-hydro': 'hydro quebec|electricite canada', 'ca-admin': 'immigration frais administratifs|passeport visa', assurances: 'assurance auto habitation',
}
export interface Guess { id: string; learned: boolean }
export interface Model { cats: Category[]; predict(text: string): Guess | null }

function features(text: string) {
  const f = new Map<string, number>()
  for (const t of terms(text)) {
    f.set(t, 1.5)
    const w = `^${t}$`
    for (let i = 0; i + 3 <= w.length; i++) f.set('#' + w.slice(i, i + 3), 1)
  }
  return f
}
const cache = new WeakMap<Doc, Model>()
export function train(doc: Doc): Model {
  const known = cache.get(doc)
  if (known) return known
  const cats = live(doc.categories).filter((c) => !c.archived && c.kind === 'depense'), ids = new Set(cats.map((c) => c.id))
  const samples: { id: string; f: Map<string, number>; learned: boolean }[] = [], seen = new Set<string>(), spread = new Map<string, number>()
  const add = (id: string, text: string, learned = false) => {
    const key = `${id}|${terms(text).join(' ')}|${learned}`, f = features(text)
    if (!ids.has(id) || !f.size || seen.has(key)) return
    seen.add(key); samples.push({ id, f, learned })
    for (const k of f.keys()) spread.set(k, (spread.get(k) ?? 0) + 1)
  }
  for (const c of cats) { add(c.id, c.name); for (const x of (EXAMPLES[c.id.replace(/^cat-/, '')] ?? '').split('|')) add(c.id, x) }
  // Les 600 dernières dépenses saisies apprennent les habitudes du foyer ; elles ne quittent pas l'appareil.
  for (const e of live(doc.entries).filter((x) => x.kind === 'depense').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 600)) add(e.categoryId, e.title, true)
  const unit = (f: Map<string, number>) => {
    let n = 0
    for (const [k, v] of f) { const x = v * (1 + Math.log((samples.length + 1) / (1 + (spread.get(k) ?? 0)))); n += x * x; f.set(k, x) }
    for (const [k, v] of f) f.set(k, v / Math.sqrt(n))
    return f
  }
  samples.forEach((s) => unit(s.f))
  const model: Model = { cats, predict(text) {
    const said = unit(features(text)), best = new Map<string, { score: number; learned: boolean }>()
    for (const { id, f, learned } of samples) {
      let score = 0
      for (const [k, v] of f) score += (said.get(k) ?? 0) * v
      if (learned) score *= 1.24
      if (score > (best.get(id)?.score ?? 0)) best.set(id, { score, learned })
    }
    const [a, b] = [...best].sort((x, y) => y[1].score - x[1].score)
    // Deux postes de la même famille à égalité : le plus général suffit et reste corrigeable.
    if (!a || a[1].score < 0.36) return null
    if (b && a[1].score - b[1].score <= 0.065) {
      const p = (id: string) => cats.find((c) => c.id === id)?.parentId
      return p(b[0]) === a[0] ? { id: a[0], learned: a[1].learned } : p(a[0]) === b[0] ? { id: b[0], learned: b[1].learned } : null
    }
    return { id: a[0], learned: a[1].learned }
  } }
  cache.set(doc, model)
  return model
}
