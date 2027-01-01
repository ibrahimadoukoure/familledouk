import type { Currency } from './money'
import type { ISODate, Month } from './dates'

export interface HistoryItem {
  at: string
  action: 'création' | 'modification' | 'suppression' | 'autre version écartée' | 'écartée : déjà saisie sur un autre appareil' | 'restauration' | 'saisies réunies' | 'désaccord tranché' | 'rétabli après une ancienne version'
  /** Valeurs précédentes des champs modifiés. */
  before?: Record<string, unknown>
  /** Nom de l'appareil qui a enregistré, en budget partagé. */
  by?: string
}
export interface Base {
  id: string
  createdAt: string
  updatedAt: string
  /** Suppression réversible : la fiche sort de tous les calculs mais reste dans la corbeille. */
  deletedAt?: string
  history: HistoryItem[]
  /** Autre version saisie sur un second appareil, à départager par le foyer. Seule la fiche elle-même entre dans les calculs. */
  dispute?: Dispute
}

/** Champs de l'autre version, `deletedAt` compris si elle avait été supprimée. */
export interface Dispute { at: string; other: Record<string, unknown> }

export interface Member extends Base { name: string; common: boolean }

export type AccountType = 'banque' | 'especes' | 'mobile' | 'epargne' | 'placement'
export interface Account extends Base {
  name: string; type: AccountType; currency: Currency
  opening: number; openingDate: ISODate; ownerId: string; archived: boolean
}

export type Nature = 'fixe' | 'variable'
export interface Category extends Base {
  name: string; kind: 'depense' | 'revenu'; parentId?: string
  nature: Nature; obligatory: boolean; archived: boolean
  /** Nom d'une icône de ui/icons ; absent : icône proposée. */
  icon?: string
}

export interface Payment {
  id: string; date: ISODate; accountId: string
  /** Part réglée, dans la devise de l'opération. */
  amount: number
  /** Montant réellement débité ou crédité, dans la devise du compte. Égal à `amount` si même devise. */
  accountAmount: number
  method: string
  /** Lot d'une saisie faite depuis « Mon mois » : permet de l'annuler d'un geste. `true` : ancien format. */
  quick?: string | true
  /** Montant réel déclaré définitif : le poste est terminé pour ce mois, même s'il a coûté moins que prévu. */
  final?: true
  /** Montant de la facture avant qu'un paiement définitif plus faible ne la solde. Une annulation le rétablit. */
  billed?: number
}
/** Dépense, facture ou revenu. Le statut n'est jamais stocké : il se déduit des paiements. */
export interface Entry extends Base {
  kind: 'depense' | 'revenu'; title: string; amount: number; currency: Currency
  categoryId: string; memberId: string; date: ISODate; due?: ISODate
  nature: Nature; obligatory: boolean; unplanned: boolean
  payments: Payment[]; note: string
  /** Sommes rendues sur cette dépense (mutuelle, proche, commerçant). Elles la réduisent à leur date ; ce ne sont pas des revenus. */
  refunds?: Payment[]
  recurringId?: string; occurrence?: ISODate; expected?: number
  /** Lot qui a créé la fiche, si elle vient de « Mon mois ». */
  quick?: string | true
  /** Registre détaillé, facultatif. Un champ vidé garde une chaîne vide : une version plus ancienne qui l'aurait perdu se distingue ainsi d'un choix. */
  beneficiary?: string; reason?: string; proof?: string
  source?: FundingSource | ''
  /** Mois dont le budget porte la dépense, s'il diffère du mois du paiement. Les comptes, eux, suivent toujours la date du paiement. */
  budgetMonth?: Month | ''
  /** Dépense payée directement par une épargne : mêmes précisions qu'un retrait. */
  use?: SavingUse
  /** Retrait d'épargne qui a financé cette dépense. */
  withdrawalId?: string
}
export type FundingSource = 'revenus' | 'report' | 'epargne-mois' | 'epargne-passee' | 'urgence' | 'autres'

export type Frequency = 'hebdo' | 'mensuel' | 'trimestriel' | 'annuel' | 'perso'
export interface Recurring extends Base {
  kind: 'depense' | 'revenu'; title: string; amount: number; currency: Currency
  categoryId: string; memberId: string; accountId: string; method: string
  frequency: Frequency; every: number; unit: 'jours' | 'mois'
  start: ISODate; end?: ISODate; nature: Nature; obligatory: boolean
  skipped: ISODate[]; archived: boolean; note: string
  /** Revenu compté comme reçu sans confirmation, pour les échéances à partir de cette date. Absent : à confirmer. */
  auto?: ISODate
  /** Anciens montants : chacun vaut pour les échéances antérieures à `until`. Trié par date. */
  former?: { until: ISODate; amount: number }[]
}

export interface Transfer extends Base {
  fromId: string; toId: string; date: ISODate
  /** Montant quittant le compte source, hors frais, dans sa devise. */
  sent: number
  /** Frais débités en plus du compte source, dans sa devise. */
  fees: number
  /** Montant arrivé sur le compte destinataire, dans sa devise. */
  received: number
  rateDate?: ISODate; rateSource: string; note: string
  /** Paiement de salaire que ce virement met de côté. */
  salaryId?: string
  /** Clôture d'un mois : postes dont le reste a été mis dans la Cagnotte. */
  released?: string[]
  /** Retrait d'épargne : pourquoi, pour quoi, et s'il doit être reconstitué. */
  use?: SavingUse
  /** Versement qui reconstitue ce retrait d'épargne. */
  rebuilds?: string
}
export interface SavingUse {
  reason: string; categoryId: string; destination: string
  /** Solde du compte d'épargne juste avant et juste après, au moment de l'enregistrement. */
  before: number; after: number
  rebuild: boolean; rebuildBy?: ISODate
}

/** Écart constaté au rapprochement : ni revenu ni dépense, toujours motivé. */
export interface Adjustment extends Base { accountId: string; date: ISODate; amount: number; reason: string }

export interface BudgetLine { categoryId: string; initial: number; revised: number }
export interface Budget extends Base {
  month: Month; currency: Currency
  income: { initial: number; revised: number }
  lines: BudgetLine[]
  /** Postes déclarés non utilisés ce mois-ci. */
  unused?: string[]
  /** Mois clôturé sans versement dans la Cagnotte, budget dépassé par exemple. `released` : restes qui ne sont plus réservés. */
  closed?: { released: string[] }
  /** Chaque changement de montant prévu, avec son motif. L'initial, lui, ne bouge plus. */
  changes?: BudgetChange[]
  /** Observations par poste. */
  lineNotes?: Record<string, string>
  /** Objectif d'épargne du mois, et ce qui est prévu. Repris des mois précédents quand il manque. */
  saving?: { goal: number; planned: number }
  /** Clôtures et réouvertures du mois. */
  log?: MonthLog[]
}
/** `categoryId` vaut « revenus » pour les revenus prévus. */
export interface BudgetChange { id: string; at: string; categoryId: string; from: number; to: number; reason: string; by?: string }
export interface MonthLog { id: string; at: string; action: 'clôture' | 'réouverture'; reason: string; by?: string }

/** Solde réel relevé sur un compte à une date. L'écart se recalcule toujours : une opération oubliée, saisie ensuite, l'explique. */
export interface BalanceCheck extends Base { accountId: string; date: ISODate; real: number; /** Solde calculé au moment du relevé. */ expected: number; note: string }
/** Chiffres d'un mois, tels qu'ils étaient à sa clôture. */
export interface ClosedReport extends Base {
  month: Month; currency: Currency; closedAt: string
  figures: Record<string, number>
  rows: { categoryId: string; name: string; initial: number; revised: number; actual: number }[]
  watch: string[]
}

export interface Goal extends Base {
  name: string; kind: 'projet' | 'placement'; accountId: string
  target: number; end?: Month; priority: 'haute' | 'normale' | 'basse'; note: string; archived: boolean
}

/** Argent entré sur le compte (emprunt reçu, remboursement encaissé, pot reçu) ou sorti (prêt accordé, remboursement, cotisation). */
export interface DebtMove extends Payment { way: 'in' | 'out' }
/**
 * Dette du foyer, prêt accordé ou tontine. Ses mouvements changent le solde des comptes mais ne sont ni un revenu ni une dépense :
 * seuls les intérêts en sont, enregistrés à part comme une opération ordinaire.
 */
export interface Debt extends Base {
  kind: 'dette' | 'pret' | 'tontine'; name: string; currency: Currency
  /** Reste dû au début du suivi. Pour une tontine : cotisations déjà versées et pas encore reçues. */
  amount: number
  payments: DebtMove[]
  /** Échéance ou cotisation régulière, à partir de `first`. */
  share?: number; every?: 'hebdo' | 'mensuel'; first?: ISODate
  /** Tontine : nombre de tours et rang auquel le foyer reçoit le pot. */
  rounds?: number; turn?: number
  note: string; archived: boolean
}

export interface Rate extends Base { date: ISODate; xofPerCad: string; source: string }

export interface Settings {
  displayCurrency: Currency
  country: 'CI' | 'CA'
  timezone: string
  /** « historique » : taux connu à la date de chaque opération ; « rapport » : dernier taux connu. */
  valuation: 'historique' | 'rapport'
  staleDays: number; alertDays: number; lockMinutes: number
  /** Verrouiller dès que l'application passe en arrière-plan. Absent : non. */
  lockOnHide?: boolean
  /** La Santé a déjà été proposée au budget : elle ne sera plus ajoutée d'office. */
  healthStart?: true
  /** Les noms de départ des deux adultes sont en place : ils ne seront plus changés d'office. */
  namesStart?: true
  /** Le montant prévu du poste scolaire a été corrigé : il ne sera plus changé d'office. */
  schoolStart?: true
  /** Les salaires réguliers sont comptés comme reçus au jour de paie : le choix de l'utilisateur vaut ensuite. */
  salaryStart?: true
  /** SODECI et eau minérale ont leurs deux lignes : elles ne seront plus ajoutées d'office. */
  waterStart?: true
  /** L'eau minérale a été ajoutée au budget là où elle manquait. */
  mineralStart?: true
  /** Les salaires comptés d'office le 1er janvier 2027 sont passés à la fin du mois, leur vraie date. */
  paydayStart?: true
  /** Ancienne épargne automatique (4.6 à 5.0), encore lue puis retirée : aucun versement n'est plus décidé par l'application. */
  autoSave?: { memberId: string; accountId: string; since: ISODate }
  /** Conseils du coach marqués comme traités, pour une semaine donnée (lundi). */
  coach?: { week: ISODate; done: string[] }
}

export interface Doc {
  schema: 1
  members: Member[]; accounts: Account[]; categories: Category[]; entries: Entry[]
  recurring: Recurring[]; transfers: Transfer[]; adjustments: Adjustment[]
  budgets: Budget[]; goals: Goal[]; rates: Rate[]
  /** Absent des budgets écrits avant la 7.0 : `checkDoc` le remplace par une liste vide. */
  debts: Debt[]
  /** Absents des budgets écrits avant la 8.0. */
  checks: BalanceCheck[]; reports: ClosedReport[]
  settings: Settings
  /** Notes libres par mois. Aucun effet sur les calculs. */
  monthNotes?: Record<Month, string>
  /** Repère laissé par une version intermédiaire ; conservé tel quel, sans effet. */
  healthV1?: boolean
}
export type Collections = Omit<Doc, 'schema' | 'settings' | 'monthNotes' | 'healthV1'>
export type CollectionName = keyof Collections
export type RecordOf<K extends CollectionName> = Collections[K][number]
export type Draft<T> = Omit<T, keyof Base> & { id?: string }
export type Errors = Record<string, string>
