/**
 * Résumé anonyme du budget, à copier soi-même dans l'IA de son choix. L'application ne l'envoie nulle part.
 * N'y entrent ni noms, ni comptes, ni intitulés, ni notes ; une catégorie créée par le foyer devient « Autre poste ».
 */
import { format, LABEL, sum } from './money'
import { addMonths, monthOf, showMonth, type ISODate } from './dates'
import { LIQUID } from './defaults'
import { canadaCategories, emptyDoc } from './defaults'
import { balance, consolidate, flows, goalView, live, rateAt } from './engine'
import { monthEnd } from './forecast'
import { quickView } from './quick'
import type { Doc } from './types'

const STANDARD = new Map([...emptyDoc().categories, ...canadaCategories()].map((c) => [c.id, c.name]))
/** Deux chiffres significatifs : l'ordre de grandeur suffit au conseil et empêche de rapprocher un relevé. */
export const coarse = (n: number) => { const p = 10 ** Math.max(0, String(Math.abs(n)).length - 2); return Math.round(n / p) * p }

export function dossier(doc: Doc, today: ISODate, question: string, rounded: boolean): string {
  const c = doc.settings.displayCurrency, f = (n: number) => format(rounded ? coarse(n) : n, c), now = monthOf(today), all = flows(doc)
  const parent = (id: string) => doc.categories.find((x) => x.id === id)?.parentId ?? id, months = [6, 5, 4, 3, 2, 1].map((n) => addMonths(now, -n)), total = (kind: string, m: string, of?: string) => consolidate(doc, all.filter((x) => x.kind === kind && monthOf(x.date) === m && (!of || parent(x.categoryId) === of)), today).total
  const known = months.filter((m) => total('depense', m) || total('revenu', m)), v = quickView(doc, now, today), p = monthEnd(doc, today)
  const label = (id: string) => STANDARD.get(id) ?? 'Autre poste'
  const posts = new Map<string, number>()
  for (const id of new Set(all.filter((x) => x.kind === 'depense' && known.includes(monthOf(x.date))).map((x) => parent(x.categoryId)))) posts.set(label(id), (posts.get(label(id)) ?? 0) + Math.round(sum(known.map((m) => total('depense', m, id))) / (known.length || 1)))
  const held = (types: string[]) => consolidate(doc, live(doc.accounts).filter((a) => types.includes(a.type)).map((a) => ({ amount: balance(doc, a, today), currency: a.currency })), today).total
  const rate = rateAt(doc.rates, today), goals = live(doc.goals).filter((g) => !g.archived)
  return [
    `Question : ${question.trim() || '(à compléter)'}`, '',
    `Contexte : foyer vivant ${doc.settings.country === 'CI' ? 'en Côte d’Ivoire' : 'au Canada'}. Montants en ${LABEL[c]}${rounded ? ', arrondis' : ''}.${rate ? ` Taux enregistré : 1 $ CA = ${rate.xofPerCad.replace('.', ',')} FCFA.` : ''}`, '',
    ...(known.length ? ['Mois passés (revenus reçus, dépenses payées) :', ...known.map((m) => `- ${showMonth(m)} : ${f(total('revenu', m))}, ${f(total('depense', m))}`), '',
      'Dépense mensuelle moyenne par poste :', ...[...posts].sort((a, b) => b[1] - a[1]).map(([n, a]) => `- ${n} : ${f(a)}`), ''] : []),
    `Mois en cours (${showMonth(now).toLowerCase()}, au ${Number(today.slice(8))}) : revenus reçus ${f(v.received)}, dépenses payées ${f(v.spent)}${v.budget ? `, budget ${f(v.planned)}` : ', sans budget'}.${p.ok ? ` Dépenses estimées en fin de mois : ${f(p.f.total)}.` : ''}`,
    `Disponible sur les comptes courants : ${f(held(LIQUID))}. Épargne : ${f(held(['epargne']))}. Placements : ${f(held(['placement']))}.`,
    ...(goals.length ? ['', 'Objectifs d’épargne :', ...goals.map((g, i) => { const x = goalView(doc, g, today), h = (n: number) => format(rounded ? coarse(n) : n, x.currency); return `- Projet ${i + 1} : ${h(x.saved)} sur ${h(g.target)}${g.end ? `, échéance ${showMonth(g.end).toLowerCase()}` : ', sans échéance'}` })] : []),
    '', 'Consigne : réponds en français, appuie chaque conseil sur ces chiffres, signale les données manquantes au lieu de les supposer et indique ce qui demande l’avis d’un professionnel.',
  ].join('\n')
}
