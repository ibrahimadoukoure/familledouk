import type { AccountType, Category, Doc, Frequency, FundingSource, Settings } from './types'

const T0 = '1970-01-01T00:00:00.000Z'
const base = (id: string) => ({ id, createdAt: T0, updatedAt: T0, history: [] })
export const FEES_CATEGORY = 'cat-frais'

type Def = [id: string, name: string, nature: 'fixe' | 'variable', obligatory: boolean, parent?: string]
const EXPENSES: Def[] = [
  ['logement', 'Logement / Loyer', 'fixe', true],
  ['electricite', 'Électricité', 'fixe', true],
  ['eau', 'SODECI', 'variable', true],
  ['eau-minerale', 'Eau minérale', 'variable', true],
  ['menage', 'Aide-ménagère', 'fixe', true],
  ['alimentation', 'Alimentation', 'variable', true],
  ['marche', 'Marché', 'variable', true, 'alimentation'],
  ['sante', 'Santé', 'variable', true],
  ['pharmacie', 'Pharmacie', 'variable', true, 'sante'],
  ['consultations', 'Consultations', 'variable', true, 'sante'],
  ['examens', 'Examens', 'variable', true, 'sante'],
  ['transport', 'Transport', 'variable', true],
  ['carburant', 'Carburant', 'variable', true, 'transport'],
  ['internet', 'Internet', 'fixe', true],
  ['telephone', 'Téléphone', 'variable', true],
  ['abonnements', 'Abonnements', 'fixe', false],
  ['assurances', 'Assurances', 'fixe', true],
  ['education', 'Éducation', 'variable', true],
  ['entretien', 'Entretien', 'variable', false],
  ['reparations', 'Réparations', 'variable', false],
  ['habillement', 'Habillement', 'variable', false],
  ['famille', 'Famille et solidarité', 'variable', false],
  ['social', 'Obligations sociales', 'variable', false],
  ['religion', 'Religion', 'variable', false],
  ['loisirs', 'Loisirs', 'fixe', false],
  ['pro', 'Dépenses professionnelles', 'variable', false],
  ['frais', 'Frais bancaires et de change', 'variable', false],
  ['divers', 'Divers', 'variable', false],
  ['imprevus', 'Imprévus', 'variable', false],
  ['autres', 'Autres', 'variable', false],
]
const INCOMES = ['Salaire', 'Prime', 'Indemnités', 'Activité secondaire', 'Prestations', 'Revenus locatifs',
  'Revenus de placement', 'Ventes occasionnelles', 'Autres revenus']

/** Catégories proposées en mode Canada, ajoutées sans toucher aux catégories ivoiriennes. */
const CANADA: Def[] = [
  ['ca-chauffage', 'Chauffage', 'variable', true],
  ['ca-hydro', 'Hydro / Électricité (Canada)', 'variable', true],
  ['ca-eau', 'Eau (Canada)', 'variable', true],
  ['ca-impots', 'Impôts et taxes', 'variable', true],
  ['ca-admin', 'Frais administratifs et immigration', 'variable', true],
  ['ca-transport', 'Transport en commun', 'fixe', true, 'transport'],
]
export const toCategory = ([id, name, nature, obligatory, parent]: Def): Category => ({
  ...base('cat-' + id), name, kind: 'depense', nature, obligatory, archived: false,
  ...(parent ? { parentId: 'cat-' + parent } : {}),
})
export const canadaCategories = () => CANADA.map(toCategory)

export const DEFAULT_SETTINGS: Settings = {
  displayCurrency: 'XOF', country: 'CI', timezone: 'Africa/Abidjan',
  valuation: 'rapport', staleDays: 30, alertDays: 7, lockMinutes: 10,
}

/** Noms des deux adultes, et leur ancienne forme dans les budgets créés avant la 4.3. */
export const FIRST_NAMES = [{ id: 'mem-1', was: 'Monsieur', name: 'Monsieur DOUKOURE' }, { id: 'mem-2', was: 'Madame', name: 'Madame DOUKOURE' }] as const

export function emptyDoc(): Doc {
  return {
    schema: 1,
    members: [
      ...FIRST_NAMES.map((n) => ({ ...base(n.id), name: n.name, common: false })),
      { ...base('mem-commun'), name: 'Commun (foyer)', common: true },
    ],
    accounts: [],
    categories: [
      ...EXPENSES.map(toCategory),
      ...INCOMES.map((name, i): Category => ({
        ...base('rev-' + (i + 1)), name, kind: 'revenu', nature: i ? 'variable' : 'fixe', obligatory: false, archived: false,
      })),
    ],
    entries: [], recurring: [], transfers: [], adjustments: [], budgets: [], goals: [], rates: [], debts: [], checks: [], reports: [],
    settings: { ...DEFAULT_SETTINGS, namesStart: true, salaryStart: true, waterStart: true, mineralStart: true, paydayStart: true },
  }
}

export const ACCOUNT_TYPES: Record<AccountType, string> = {
  banque: 'Compte bancaire', especes: 'Espèces', mobile: 'Mobile Money', epargne: 'Épargne', placement: 'Placement',
}
/** Catégorie « Salaire ». */
export const SALARY = 'rev-1'
export const LIQUID: AccountType[] = ['banque', 'especes', 'mobile']
/** Compte de l'argent prévu et non utilisé. Son type reste « épargne » pour les versions déjà installées, mais il n'est jamais compté dans l'épargne. */
export const CAGNOTTE = 'acc-cagnotte'
export const isUnused = (a: { id: string } | undefined) => a?.id === CAGNOTTE
export const isSaving = (a: { id: string; type: AccountType } | undefined) => a?.type === 'epargne' && !isUnused(a)
export const FREQUENCIES: Record<Frequency, string> = {
  hebdo: 'Chaque semaine', mensuel: 'Chaque mois', trimestriel: 'Chaque trimestre', annuel: 'Chaque année', perso: 'Personnalisée',
}
export const METHODS = ['Espèces', 'Virement', 'Carte bancaire', 'Chèque', 'Prélèvement', 'Orange Money', 'MTN MoMo',
  'Moov Money', 'Wave', 'Virement Interac', 'Autre']
export const TIMEZONES: Record<string, string> = {
  'Africa/Abidjan': 'Abidjan',
  'America/St_Johns': 'Terre-Neuve (St. John’s)',
  'America/Halifax': 'Atlantique (Halifax, Moncton)',
  'America/Toronto': 'Est (Montréal, Ottawa, Toronto)',
  'America/Winnipeg': 'Centre (Winnipeg)',
  'America/Regina': 'Saskatchewan (Regina)',
  'America/Edmonton': 'Rocheuses (Calgary, Edmonton)',
  'America/Vancouver': 'Pacifique (Vancouver)',
}
export const SOURCES: Record<FundingSource, string> = {
  revenus: 'Revenus du mois', report: 'Solde reporté du mois précédent', 'epargne-mois': 'Épargne du mois', 'epargne-passee': 'Épargne des mois précédents',
  urgence: 'Fonds d’urgence', autres: 'Autres ressources',
}
