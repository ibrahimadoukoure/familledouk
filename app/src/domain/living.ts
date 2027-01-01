/**
 * Repères du coût de la vie. Chaque valeur vient d'une source publiée, avec sa période. Rien n'est estimé ici :
 * quand un repère n'existe pas, l'écran le dit. À relire quand les organismes publient de nouveaux chiffres.
 */
import { convert, sum, type Currency } from './money'
import { addMonths, monthOf, type ISODate, type Month } from './dates'
import { consolidate, flows, rateAt } from './engine'
import type { Doc } from './types'

export type Country = 'CI' | 'CA'
export type Group = 'logement' | 'alimentation' | 'transport' | 'maison' | 'loisirs' | 'sante' | 'autres'
export const GROUPS: Record<Group, string> = { logement: 'Logement, eau et énergie', alimentation: 'Alimentation', transport: 'Transport', maison: 'Communications et maison', loisirs: 'Loisirs', sante: 'Santé et soins', autres: 'Autres dépenses' }
/** Date à laquelle les valeurs ci-dessous ont été relevées. */
export const CHECKED: ISODate = '2026-12-26'
export interface Source { name: string; url: string; period: string }
export const SOURCES = {
  ecm: { name: 'Statistique Canada, Enquête sur les dépenses des ménages', url: 'https://www150.statcan.gc.ca/n1/pub/11-627-m/11-627-m2025026-eng.htm', period: 'année 2023, publiée le 21 mai 2025' },
  ipc: { name: 'Statistique Canada, Indice des prix à la consommation', url: 'https://www150.statcan.gc.ca/n1/daily-quotidien/261214/dq261214a-eng.htm', period: 'novembre 2026, publié le 14 décembre 2026' },
  schl: { name: 'SCHL, critère de logement abordable', url: 'https://www.cmhc-schl.gc.ca/fr/data-and-research/core-housing-need/identifying-core-housing-need', period: 'définition en vigueur, relevée le 26 décembre 2026' },
  ihpc: { name: 'ANStat, indice harmonisé des prix, relayé par l’Agence Ecofin', url: 'https://www.agenceecofin.com/actualites/1609-141604-cote-d-ivoire-les-prix-a-la-consommation-progressent-de-1-2-en-glissement-annuel', period: 'août 2026, publié le 16 septembre 2026' },
  ehcvm: { name: 'ANStat, enquête sur les conditions de vie des ménages, citée par l’African Scientific Journal', url: 'https://africanscientificjournal.com/index.php/AfricanScientificJournal/article/download/1292/1183/1320', period: 'enquête 2021-2022, ménages non pauvres' },
  ppa: { name: 'Banque mondiale, parité de pouvoir d’achat (PIB)', url: 'https://data.worldbank.org/indicator/PA.NUS.PPP', period: 'année 2025' },
} satisfies Record<string, Source>

/** Dépense annuelle moyenne d'un ménage canadien en 2023, en dollars. */
export const CANADA_TOTAL = 76_750
const CANADA: Record<Group, number> = { logement: 24_671, alimentation: 12_046, transport: 12_090, maison: 9_404, loisirs: 5_231, sante: 4_947, autres: 8_361 }
/** Part de chaque poste dans la dépense d'un ménage, en pour mille. Absente : aucun repère publié retrouvé. */
export const SHARES: Record<Country, Partial<Record<Group, number>>> = {
  CA: Object.fromEntries(Object.entries(CANADA).map(([k, n]) => [k, Math.round((n * 1000) / CANADA_TOTAL)])) as Record<Group, number>,
  CI: { alimentation: 463 },
}
/** Hausse des prix sur douze mois, en dixièmes de pour cent. */
export const PRICES: Record<Country, { all: number } & Partial<Record<Group, number>>> = {
  CA: { all: 24, alimentation: 20, logement: 14, transport: 55, maison: 5, sante: 17, loisirs: 35 },
  CI: { all: 12, alimentation: 12, transport: 41, maison: -4 },
}
/** Part maximale du revenu avant impôt consacrée à un logement abordable au Canada, en pour cent. */
export const HOUSING_LIMIT = 30
/** Monnaie nationale nécessaire pour acheter ce qu'un dollar américain achète aux États-Unis. */
const PPP: Record<Currency, number> = { XOF: 216.221332, CAD: 1.166683 }
/** Francs CFA qui offrent en Côte d'Ivoire le même niveau d'achat qu'un dollar canadien au Canada. */
export const PARITY = (PPP.XOF / PPP.CAD).toFixed(2)

const BY_ID: Record<string, Group> = {
  logement: 'logement', electricite: 'logement', eau: 'logement', 'ca-hydro': 'logement', 'ca-eau': 'logement', 'ca-chauffage': 'logement', 'eau-minerale': 'alimentation', alimentation: 'alimentation', marche: 'alimentation', transport: 'transport', carburant: 'transport', 'ca-transport': 'transport',
  internet: 'maison', telephone: 'maison', menage: 'maison', entretien: 'maison', abonnements: 'maison', loisirs: 'loisirs', sante: 'sante', pharmacie: 'sante', consultations: 'sante', examens: 'sante',
}
export function groupOf(doc: Doc, id: string): Group {
  const direct = BY_ID[id.replace(/^cat-/, '')], parent = doc.categories.find((c) => c.id === id)?.parentId
  return direct ?? (parent ? BY_ID[parent.replace(/^cat-/, '')] : undefined) ?? 'autres'
}

export interface Living {
  currency: Currency; months: Month[]; spent: number; income: number; missing: boolean
  rows: { group: Group; amount: number; share: number; ref: number | null; rise: number | null }[]
  /** Surcoût mensuel des mêmes achats un an plus tard, aux hausses publiées. Faute de hausse propre au poste, l'indice général s'applique. */
  dearer: number
  housing: { share: number; ok: boolean } | null
}
/** Dépenses mensuelles moyennes sur les trois derniers mois complets renseignés, sinon sur le mois en cours. */
export function living(doc: Doc, country: Country, today: ISODate): Living | null {
  const all = flows(doc), now = monthOf(today), used = (m: Month) => all.some((f) => f.kind === 'depense' && monthOf(f.date) === m)
  const full = [1, 2, 3, 4, 5, 6].map((n) => addMonths(now, -n)).filter(used).slice(0, 3), months = full.length ? full : used(now) ? [now] : []
  if (!months.length) return null
  let missing = false
  const mean = (l: typeof all) => { const c = consolidate(doc, l, today); if (c.missing.length) missing = true; return Math.round(c.total / months.length) }
  const mine = all.filter((f) => months.includes(monthOf(f.date))), of = (g: Group) => mean(mine.filter((f) => f.kind === 'depense' && groupOf(doc, f.categoryId) === g))
  const amounts = (Object.keys(GROUPS) as Group[]).map((group) => ({ group, amount: of(group) })), spent = sum(amounts.map((a) => a.amount)), income = mean(mine.filter((f) => f.kind === 'revenu'))
  const price = PRICES[country], housing = amounts.find((a) => a.group === 'logement')!.amount
  return { currency: doc.settings.displayCurrency, months, spent, income, missing,
    rows: amounts.map((a) => ({ ...a, share: spent > 0 ? Math.round((a.amount * 1000) / spent) : 0, ref: SHARES[country][a.group] ?? null, rise: price[a.group] ?? null })).sort((a, b) => b.amount - a.amount),
    dearer: sum(amounts.map((a) => Math.round((a.amount * (price[a.group] ?? price.all)) / 1000))),
    housing: income > 0 ? { share: Math.round((housing * 1000) / income), ok: housing * 100 < income * HOUSING_LIMIT } : null }
}
/** Même niveau de vie dans l'autre pays, selon la parité de pouvoir d'achat, et simple conversion au taux enregistré. */
export function elsewhere(doc: Doc, amount: number, from: Currency, today: ISODate) {
  const to: Currency = from === 'XOF' ? 'CAD' : 'XOF', rate = rateAt(doc.rates, today)
  return { to, same: convert(amount, from, to, PARITY), exchanged: rate ? convert(amount, from, to, rate.xofPerCad) : null, rate }
}
/** Au-delà d'un an, les repères sont signalés comme anciens. */
export const outdated = (today: ISODate) => today.slice(0, 7) > addMonths(CHECKED.slice(0, 7), 12)
