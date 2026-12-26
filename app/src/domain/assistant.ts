/** Saisie rapide : règles locales et déterministes. Il lit les chiffres de « Mon mois », n'en produit aucun, et n'envoie rien. */
import { format, parseAmount, type Currency } from './money'
import { live } from './engine'
import type { QuickView } from './quick'
import type { Doc } from './types'

const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
  .filter((w) => w.length > 2 && !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/[sx]$/, '') : w))
const STOP = new Set('les des une mon mes dans sur pour qui est que moi par aux avec pas nos plus cette quel quelle quels quelles ai avons fait ete franc francs fcfa cfa mille ajoute ajouter achat'.split(' '))

/** Mots courants en Côte d'Ivoire et au Canada, par identifiant de catégorie. */
const HINTS: Record<string, string> = {
  'cat-sante': 'soin clinique medecin docteur hospitalisation consultation examen hopital laboratoire', 'cat-pharmacie': 'pharmacie medicament ordonnance',
  'cat-alimentation': 'course nourriture repas cuisine supermarche riz poulet poisson viande pain epicerie', 'cat-marche': 'marche attieke legume condiment',
  'cat-electricite': 'cie courant lumiere electricite', 'cat-eau': 'sodeci', 'cat-logement': 'maison loyer bail', 'cat-ecole': 'scolarite ecole cantine', 'cat-education': 'scolarite ecole cours cantine fourniture',
  'cat-internet': 'wifi fibre internet', 'cat-telephone': 'telephone forfait credit recharge', 'cat-menage': 'bonne domestique menagere nounou', 'cat-loisirs': 'sortie cinema restaurant maquis',
  'cat-transport': 'taxi gbaka woro yango bus uber peage', 'cat-carburant': 'essence gasoil carburant station', 'cat-famille': 'parent maman papa famille', 'cat-reparations': 'reparation garage mecanicien plombier',
  'cat-habillement': 'vetement chaussure tailleur', 'cat-religion': 'offrande dime quete eglise mosquee zakat',
}
const INTENTS: Record<Intent, string> = {
  due: 'payer regler facture impaye du echeance charge manque', cash: 'solde disponible argent poche caisse recu encaisse entree',
  forecast: 'prevision prevue marge epargne epargner economiser cote', spent: 'depense depenser paye sorti total beaucoup consomme poste', alerts: 'analyse conseil alerte depasse depassement risque attention surveiller bilan',
}
type Intent = 'due' | 'cash' | 'forecast' | 'spent' | 'alerts'

/** Montant d'une phrase. « 2 poulets 8000 » : le plus grand nombre est le prix ; « 15.000 » et « 15 mille » valent quinze mille. */
export function amountIn(text: string, currency: Currency): number | null {
  const found = [...text.matchAll(/(\d{1,3}(?:[ .\u00a0\u202f]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(mille|k\b)?/gi)].flatMap((m) => {
    const n = m[2] ? Math.round(Number(m[1]!.replace(/\s/g, '').replace(',', '.')) * 1000 * (currency === 'CAD' ? 100 : 1)) : parseAmount(m[1]!, currency)
    return n && Number.isSafeInteger(n) ? [n] : []
  })
  return found.length ? Math.max(...found) : null
}

/** Ce qui reste d'une phrase sans son montant ni ses mots d'usage : « Pharmacie doliprane 5000 » donne « Pharmacie doliprane ». */
export function detailIn(text: string): string {
  const rest = text.replace(/\d{1,3}(?:[ .\u00a0\u202f]\d{3})+(?:,\d{1,2})?\s*(?:mille|k\b)?|\d+(?:[.,]\d{1,2})?\s*(?:mille|k\b)/gi, ' ')
    .replace(/(^|\s)\d{3,}(?:[.,]\d{1,2})?(?=\s|$)/g, ' ').replace(/\b(?:f\s?cfa|xof|cad|francs?)\b|\$\s?ca\b|\$/gi, ' ')
    .replace(/^\s*(?:ajoute[rz]?|achat(?:\s+de)?|pay[ée]e?s?)\s+/i, '').replace(/\s+/g, ' ').replace(/^[\s:,;-]+|[\s:,;-]+$/g, '')
  return rest ? (rest[0]!.toUpperCase() + rest.slice(1)).slice(0, 100) : ''
}

export function guessCategory(doc: Doc, text: string): string | null {
  const said = words(text)
  if (!said.length) return null
  let best: string | null = null, top = 0
  for (const c of live(doc.categories)) {
    if (c.archived || c.kind !== 'depense') continue
    const names = new Set([...words(c.name), ...words(HINTS[c.id] ?? '')])
    const used = new Set(live(doc.entries).filter((e) => e.categoryId === c.id).slice(-12).flatMap((e) => words(e.title)))
    const score = said.reduce((s, w) => s + (names.has(w) ? 3 : used.has(w) ? 2 : w.length > 5 && [...names].some((n) => n.length > 5 && n.slice(0, 5) === w.slice(0, 5)) ? 1 : 0), 0)
    if (score > top) { top = score; best = c.id }
  }
  return best
}

export interface Answer { text: string; add?: { categoryId: string; name: string; amount: number; detail: string }; choose?: number }
export function answer(doc: Doc, v: QuickView, question: string): Answer {
  const f = (n: number) => format(n, v.currency), name = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? ''
  const amount = amountIn(question, v.currency), id = guessCategory(doc, question)
  if (id) {
    const parent = doc.categories.find((c) => c.id === id)?.parentId, l = v.lines.find((x) => x.id === id) ?? v.lines.find((x) => x.id === parent)
    const out = v.outside.find((x) => x.categoryId === id)?.actual ?? 0
    const text = !l ? `${name(id)} : ${f(out)} payés, sans enveloppe prévue ce mois.`
      : !l.planned ? `${l.name} : ${f(l.paid)} payés, sans enveloppe définie.`
        : `${l.name} : ${f(l.paid)} payés sur ${f(l.planned)}. ${l.left < 0 ? 'Dépassement de ' + f(-l.left) : 'Reste ' + f(l.left)}.`
    return amount ? { text, add: { categoryId: id, name: name(id), amount, detail: detailIn(question) } } : { text }
  }
  if (amount) return { text: `Je n’ai pas reconnu le poste. Où ranger ${f(amount)} ?`, choose: amount }
  const said = words(question), rank = (Object.keys(INTENTS) as Intent[]).map((k) => ({ k, n: said.filter((w) => INTENTS[k].split(' ').includes(w)).length })).sort((a, b) => b.n - a.n)[0]!
  const due = v.lines.filter((l) => l.fixed && l.left > 0), over = v.lines.filter((l) => l.planned > 0 && l.left < 0), left = v.lines.reduce((s, l) => s + Math.max(0, l.left), 0)
  const big = [...v.lines.map((l) => ({ n: l.name, a: l.paid })), ...v.outside.map((o) => ({ n: name(o.categoryId), a: o.actual }))].sort((a, b) => b.a - a.a)[0]
  if (question && !rank.n) return { text: 'Je sais lire les dépenses, les charges à régler, le solde et la prévision du mois. Écrivez par exemple « Courses 15 000 » ou « reste à payer ».' }
  switch (question ? rank.k : 'due') {
    case 'due': return { text: !v.budget ? 'Aucun budget pour ce mois : je ne peux pas dire ce qui reste à régler.' : due.length ? `Charges fixes à régler : ${f(due.reduce((s, l) => s + l.left, 0))}. ${due.map((l) => `${l.name} ${f(l.left)}`).join(', ')}.` : 'Toutes les charges fixes budgétées sont couvertes.' }
    case 'cash': return { text: `Solde des mouvements du mois : ${f(v.balance)}. Entrées ${f(v.received)}, dépenses ${f(v.spent)}, virements nets ${f(v.transfers)}. Le solde initial des comptes n’y est pas.` }
    case 'forecast': return { text: v.forecast === null ? 'Aucun budget pour ce mois : je ne calcule pas de prévision.' : `Une fois les enveloppes dépensées, il resterait ${f(v.forecast)}, avec ${f(v.income)} de revenus.` }
    case 'spent': return { text: `Dépenses du mois : ${f(v.spent)}.${big?.a ? ` Premier poste : ${big.n} (${f(big.a)}).` : ''}` }
    case 'alerts': return { text: [over.length ? `Budget dépassé : ${over.map((l) => `${l.name} de ${f(-l.left)}`).join(', ')}.` : v.budget ? 'Aucune enveloppe dépassée.' : 'Aucun budget pour ce mois.', v.outside.length ? `Hors budget : ${v.outside.map((o) => `${name(o.categoryId)} ${f(o.actual)}`).join(', ')}.` : '', v.budget ? `Il reste ${f(left)} dans les enveloppes.` : ''].filter(Boolean).join(' ') }
  }
}
