/**
 * Résumé anonyme du budget, à copier soi-même dans l'IA de son choix. L'application ne l'envoie nulle part.
 * N'y entrent ni noms, ni comptes, ni intitulés, ni notes ; une catégorie créée par le foyer devient « Autre poste ».
 */
import { CURRENCIES, format, LABEL, sum, type Currency } from './money'
import { dues } from './commitments'
import { addMonths, monthOf, showMonth, type ISODate } from './dates'
import { isSaving, isUnused, LIQUID } from './defaults'
import { canadaCategories, emptyDoc } from './defaults'
import { balance, consolidate, flows, goalView, live, rateAt, type Consolidated } from './engine'
import { monthEnd } from './forecast'
import { quickView } from './quick'
import type { Account, Doc } from './types'

const STANDARD = new Map([...emptyDoc().categories, ...canadaCategories()].map((c) => [c.id, c.name]))
/** Deux chiffres significatifs : l'ordre de grandeur suffit au conseil et empêche de rapprocher un relevé. */
export const coarse = (n: number) => { const p = 10 ** Math.max(0, String(Math.abs(n)).length - 2); return Math.round(n / p) * p }

/** La question peut contenir un nom ou un numéro : elle n'entre dans le texte que si `withQuestion` est demandé. */
export function dossier(doc: Doc, today: ISODate, question: string, rounded: boolean, withQuestion = false): string {
  const c = doc.settings.displayCurrency, f = (n: number) => format(rounded ? coarse(n) : n, c), now = monthOf(today), all = flows(doc)
  const parent = (id: string) => doc.categories.find((x) => x.id === id)?.parentId ?? id, months = [6, 5, 4, 3, 2, 1].map((n) => addMonths(now, -n)), total = (kind: string, m: string, of?: string) => consolidate(doc, all.filter((x) => x.kind === kind && monthOf(x.date) === m && (!of || parent(x.categoryId) === of)), today)
  const g = (n: number, k: Currency) => format(rounded ? coarse(n) : n, k)
  /** Un montant sans taux est écrit à part, dans sa devise : il n'est ni converti ni passé sous silence. */
  const whole = (x: Consolidated) => [...(x.total || !x.missing.length ? [f(x.total)] : []), ...x.missing.map((m) => `${g(m.amount, m.currency)} (sans taux de change)`)].join(' et ')
  const some = (x: Consolidated) => x.total !== 0 || x.missing.length > 0
  const known = months.filter((m) => some(total('depense', m)) || some(total('revenu', m))), v = quickView(doc, now, today), p = monthEnd(doc, today)
  const owed = CURRENCIES.flatMap((k) => dues(doc, now, today, k).map((x) => ({ k, amount: x.amount })))
  const label = (id: string) => STANDARD.get(id) ?? 'Autre poste'
  const posts = new Map<string, number>()
  for (const id of new Set(all.filter((x) => x.kind === 'depense' && known.includes(monthOf(x.date))).map((x) => parent(x.categoryId)))) posts.set(label(id), (posts.get(label(id)) ?? 0) + Math.round(sum(known.map((m) => total('depense', m, id).total)) / (known.length || 1)))
  const held = (of: (a: Account) => boolean) => consolidate(doc, live(doc.accounts).filter(of).map((a) => ({ amount: balance(doc, a, today), currency: a.currency })), today)
  const rate = rateAt(doc.rates, today), unconverted = [...new Set(known.flatMap((m) => total('depense', m).missing.map((x) => x.currency)))]
  const mine = all.filter((x) => x.kind === 'depense' && monthOf(x.date) === now), abroad = CURRENCIES.filter((k) => k !== c).flatMap((k) => {
    const l = mine.filter((x) => x.currency === k), real = l.filter((x) => x.real?.currency === c), n = (y: typeof l) => sum(y.map((x) => x.amount))
    return l.length ? [`Dépenses libellées en ${LABEL[k]} ce mois-ci : ${g(n(l), k)}${real.length ? `, dont ${g(n(real), k)} payés par un compte en ${LABEL[c]} pour ${f(sum(real.map((x) => x.real!.amount)))}` : ''}.`] : []
  }), goals = live(doc.goals).filter((g) => !g.archived)
  return [
    ...(withQuestion && question.trim() ? [`Question : ${question.trim()}`, ''] : []),
    `Contexte : foyer vivant ${doc.settings.country === 'CI' ? 'en Côte d’Ivoire' : 'au Canada'}. Montants en ${LABEL[c]}${rounded ? ', arrondis' : ''}.${rate ? ` Taux enregistré : 1 $ CA = ${rate.xofPerCad.replace('.', ',')} FCFA.` : ''}`, '',
    ...(known.length ? ['Mois passés (revenus reçus, dépenses payées) :', ...known.map((m) => `- ${showMonth(m)} : ${whole(total('revenu', m))}, ${whole(total('depense', m))}`), '',
      `Dépense mensuelle moyenne par poste${unconverted.length ? `, hors montants en ${unconverted.map((k) => LABEL[k]).join(', ')} sans taux` : ''} :`, ...[...posts].sort((a, b) => b[1] - a[1]).map(([n, a]) => `- ${n} : ${f(a)}`), ''] : []),
    `Mois en cours (${showMonth(now).toLowerCase()}, au ${Number(today.slice(8))}) : revenus reçus ${whole(total('revenu', now))}, dépenses payées ${whole(total('depense', now))}${v.budget ? `, budget ${f(v.planned)}` : ', sans budget'}.${p.ok ? ` Dépenses estimées en fin de mois : ${f(p.f.total)}, opérations en ${LABEL[c]} seulement.` : ''}${owed.length ? ` Charges connues restant à payer : ${CURRENCIES.flatMap((k) => { const n = sum(owed.filter((x) => x.k === k).map((x) => x.amount)); return n ? [g(n, k)] : [] }).join(' et ')}.` : ''}`,
    ...abroad,
    `Disponible sur les comptes courants : ${whole(held((a) => LIQUID.includes(a.type)))}. Épargne : ${whole(held(isSaving))}. Prévu et non utilisé, mis à part : ${whole(held(isUnused))}. Placements : ${whole(held((a) => a.type === 'placement'))}.`,
    ...(goals.length ? ['', 'Objectifs d’épargne :', ...goals.map((g, i) => { const x = goalView(doc, g, today), h = (n: number) => format(rounded ? coarse(n) : n, x.currency); return `- Projet ${i + 1} : ${h(x.saved)} sur ${h(g.target)}${g.end ? `, échéance ${showMonth(g.end).toLowerCase()}` : ', sans échéance'}` })] : []),
    '', 'Consigne : réponds en français, appuie chaque conseil sur ces chiffres, signale les données manquantes au lieu de les supposer et indique ce qui demande l’avis d’un professionnel.',
  ].join('\n')
}
