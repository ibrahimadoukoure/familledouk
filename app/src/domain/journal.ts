import type { Currency } from './money'
import type { ISODate } from './dates'
import { moveName } from './debts'
import { FEES_CATEGORY } from './defaults'
import { live, paidAmount, refundedAmount, statusOf } from './engine'
import type { Doc } from './types'

export type RowType = 'Dépense' | 'Revenu' | 'Virement' | 'Change' | 'Ajustement' | 'Dette ou prêt'
export interface JournalRow {
  id: string; collection: 'entries' | 'transfers' | 'adjustments' | 'debts'; date: ISODate; type: RowType; title: string
  category: string; categoryId: string; member: string; memberId: string; accounts: string; accountIds: string[]
  status: string; amount: number; paid: number; currency: Currency; sign: 1 | -1 | 0; note: string; search: string
  /** Dates des paiements réels. */
  paidOn: ISODate[]
  /** Total remboursé, déjà déduit des dépenses. */
  refunded?: number
  /** Fiche de dette dont cette ligne est un mouvement. */
  debtId?: string
}
export interface Filters { from?: string; to?: string; text?: string; type?: string; status?: string; memberId?: string; accountId?: string; categoryId?: string
  /** Mois ou année des paiements : retrouve les opérations derrière un total « payé ». */
  paidIn?: string }

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

export function journal(doc: Doc, f: Filters = {}): JournalRow[] {
  const acc = new Map(doc.accounts.map((a) => [a.id, a])), cat = new Map(doc.categories.map((c) => [c.id, c])), mem = new Map(doc.members.map((m) => [m.id, m.name]))
  const rows: Omit<JournalRow, 'search'>[] = []
  for (const e of live(doc.entries)) {
    const income = e.kind === 'revenu', st = statusOf(e), moves = [...e.payments, ...(e.refunds ?? [])], ids = [...new Set(moves.map((p) => p.accountId))]
    rows.push({ id: e.id, collection: 'entries', date: e.date, type: income ? 'Revenu' : 'Dépense', title: e.title,
      category: cat.get(e.categoryId)?.name ?? '', categoryId: e.categoryId, member: mem.get(e.memberId) ?? '', memberId: e.memberId,
      accounts: ids.map((i) => acc.get(i)?.name).join(', '), accountIds: ids,
      status: income ? { payée: 'encaissé', partielle: 'partiel', impayée: 'attendu' }[st] : st,
      amount: e.amount, paid: paidAmount(e), currency: e.currency, sign: income ? 1 : -1, note: e.note, paidOn: moves.map((p) => p.date), refunded: refundedAmount(e) })
  }
  for (const t of live(doc.transfers)) {
    const a = acc.get(t.fromId)!, b = acc.get(t.toId)!
    rows.push({ id: t.id, collection: 'transfers', date: t.date, type: a.currency === b.currency ? 'Virement' : 'Change', title: `${a.name} → ${b.name}`,
      category: '', categoryId: t.fees ? FEES_CATEGORY : '', member: '', memberId: '', accounts: `${a.name}, ${b.name}`, accountIds: [a.id, b.id], status: 'effectué',
      amount: t.sent, paid: t.sent, currency: a.currency, sign: 0, note: t.note, paidOn: [t.date] })
  }
  for (const x of live(doc.adjustments)) {
    const a = acc.get(x.accountId)!
    rows.push({ id: x.id, collection: 'adjustments', date: x.date, type: 'Ajustement', title: x.reason, category: '', categoryId: '', member: '', memberId: '',
      accounts: a.name, accountIds: [a.id], status: 'effectué', amount: x.amount, paid: x.amount, currency: a.currency, sign: 0, note: '', paidOn: [x.date] })
  }
  for (const x of live(doc.debts)) for (const p of x.payments) {
    rows.push({ id: p.id, collection: 'debts', debtId: x.id, date: p.date, type: 'Dette ou prêt', title: moveName(x, p.way), category: '', categoryId: '', member: '', memberId: '',
      accounts: acc.get(p.accountId)?.name ?? '', accountIds: [p.accountId], status: 'effectué', amount: p.amount, paid: p.amount, currency: x.currency, sign: 0, note: x.note, paidOn: [p.date] })
  }
  const children = new Set(doc.categories.filter((c) => c.parentId === f.categoryId).map((c) => c.id))
  const text = fold(f.text?.trim() ?? '')
  return rows.map((r) => ({ ...r, search: fold([r.title, r.note, r.category, r.member, r.accounts].join(' ')) }))
    .filter((r) => (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to) && (!f.paidIn || r.paidOn.some((d) => d.startsWith(f.paidIn!))) && (!f.type || r.type === f.type) && (!f.status || r.status === f.status)
      && (!f.memberId || r.memberId === f.memberId) && (!f.accountId || r.accountIds.includes(f.accountId))
      && (!f.categoryId || r.categoryId === f.categoryId || children.has(r.categoryId)) && (!text || r.search.includes(text)))
    .sort((a, b) => b.date.localeCompare(a.date))
}
