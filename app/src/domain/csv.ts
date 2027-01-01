import { toInput } from './money'
import type { JournalRow } from './journal'

/** Neutralise les cellules que les tableurs interpréteraient comme des formules. */
const cell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) && !/^-?\d+(,\d+)?$/.test(v) ? "'" + v : v
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
/** CSV français : point-virgule, virgule décimale, BOM pour Excel. */
export function journalCsv(rows: JournalRow[]): string {
  const head = ['Date', 'Type', 'Intitulé', 'Catégorie', 'Personne', 'Compte', 'Statut', 'Montant', 'Payé', 'Reste', 'Remboursé', 'Devise', 'Note', 'Identifiant', 'Mois budgétaire', 'Motif', 'Bénéficiaire', 'Moyen de paiement', 'Source du financement', 'Non prévue', 'Justificatif', 'Enregistrée le']
  const lines = rows.map((r) => [r.date, r.type, r.title, r.category, r.member, r.accounts, r.status,
    toInput(r.amount, r.currency), toInput(r.paid, r.currency), toInput(r.amount - r.paid, r.currency), toInput(r.refunded ?? 0, r.currency), r.currency, r.note, r.id,
    r.budgetMonth ?? '', r.reason ?? '', r.beneficiary ?? '', r.method ?? '', r.source ?? '', r.unplanned ? 'oui' : '', r.proof ?? '', r.recorded ?? ''].map(cell).join(';'))
  return '\ufeff' + [head.join(';'), ...lines].join('\r\n')
}
