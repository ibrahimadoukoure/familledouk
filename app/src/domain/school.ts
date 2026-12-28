/**
 * Correction demandée par l'utilisateur : le montant prévu du poste scolaire, une seule fois par budget.
 * L'ancien montant n'était écrit nulle part dans l'application : il vivait dans les données chiffrées de chaque appareil,
 * qu'aucune publication ne pouvait changer. Seuls les budgets antérieurs à la correction sont concernés, quel que soit leur ancien montant.
 */
import { addMonths, monthOf } from './dates'
import { setSettings, type Clock } from './commands'
import { live } from './engine'
import { planOf, changePlan } from './plan'
import { closureOf } from './pots'
import { quickView } from './quick'
import type { Doc } from './types'

export const SCHOOL_AMOUNT = 55_000
/** Un budget créé après cette date n'a jamais porté l'ancien montant. */
const BEFORE = '2026-12-31T00:00:00.000Z'
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const SCHOOL = /\b(ecoles?|scolarites?|scolaires?|maternelle|creche)\b/, WIDER = /\beducation\b/

/** Le poste scolaire du mois et la ligne à corriger, ou null. Un poste nommé « École » passe avant le poste général « Éducation ». */
function target(doc: Doc, today: string) {
  const now = monthOf(today), month = closureOf(doc, now) ? addMonths(now, 1) : now
  if (!live(doc.budgets).some((b) => b.currency === 'XOF' && b.month <= month && b.createdAt < BEFORE)) return null
  const work: Doc = { ...doc, settings: { ...doc.settings, displayCurrency: 'XOF' } }
  const lines = quickView(work, month, today).lines.filter((l) => l.planned > 0)
  const line = lines.find((l) => SCHOOL.test(plain(l.name)))
  if (line) {
    // Plusieurs charges dans un poste scolaire (cantine, transport…) : seule celle qui porte le nom de l'école change.
    const all = planOf(work, line, today), bills = all.filter((r) => r.kind === 'charge'), named = bills.filter((r) => SCHOOL.test(plain(r.name)))
    const bill = bills.length === 1 ? bills[0] : named.length === 1 ? named[0] : undefined, own = all.at(-1)!
    return { work, month, line, rows: bills.length > 1 && bill ? [bill] : [...(bill ? [bill] : []), own] }
  }
  for (const l of lines) { const bills = planOf(work, l, today).filter((r) => r.kind === 'charge' && SCHOOL.test(plain(r.name))); if (bills.length === 1) return { work, month, line: l, rows: bills } }
  const wide = lines.find((l) => WIDER.test(plain(l.name))), rows = wide ? planOf(work, wide, today) : []
  return wide && rows.length === 1 ? { work, month, line: wide, rows } : null
}
export const awaitsSchool = (doc: Doc, today: string) => !doc.settings.schoolStart && target(doc, today) !== null

/** Ce mois et les suivants. Les paiements enregistrés, les mois passés et les mois clôturés ne sont pas touchés. */
export function correctSchool(doc: Doc, clock: Clock): { doc: Doc; name: string | null } {
  const t = doc.settings.schoolStart ? null : target(doc, clock.today)
  if (!t) return { doc, name: null }
  const rows = t.rows.map((r) => ({ ...r, amount: SCHOOL_AMOUNT })), changed = changePlan(t.work, rows, t.month, clock)
  return { doc: setSettings({ ...changed, settings: doc.settings }, { schoolStart: true }), name: rows.some((r) => r.amount !== r.current) ? t.line.name : null }
}
