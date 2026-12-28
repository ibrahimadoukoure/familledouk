/**
 * Relevé de compte au format CSV : lecture, repérage des lignes déjà saisies, puis enregistrement des lignes choisies.
 * Le fichier est lu sur l'appareil. Rien n'est écrit avant la validation, et relire le même relevé n'ajoute rien.
 */
import { train, norm } from './classify'
import { save, type Clock } from './commands'
import { daysBetween, isDate, type ISODate } from './dates'
import { live, movements, SALARY } from './engine'
import { DECIMALS, MAX_MINOR, type Currency } from './money'
import { OTHER_INCOME } from './debts'
import type { Account, Doc } from './types'

export type Role = 'date' | 'label' | 'amount' | 'debit' | 'credit'
/** Numéro de colonne de chaque rôle ; -1 : absente. `amount` est signé, `debit` et `credit` ne le sont pas. */
export type Columns = Record<Role, number>
export interface Table { head: string[]; rows: string[][]; columns: Columns }

/** Découpe un CSV, guillemets compris. Le séparateur est celui qui donne le plus de colonnes régulières. */
export function parseCsv(text: string): string[][] {
  const cut = (sep: string) => {
    const rows: string[][] = [[]]
    let cell = '', quoted = false
    const src = text.replace(/^\ufeff/, '')
    for (let i = 0; i < src.length; i++) {
      const c = src[i]!
      if (quoted) { if (c !== '"') cell += c; else if (src[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
      else if (c === '"' && !cell.trim()) { quoted = true; cell = '' }
      else if (c === sep) { rows.at(-1)!.push(cell.trim()); cell = '' }
      else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; rows.at(-1)!.push(cell.trim()); cell = ''; rows.push([]) }
      else cell += c
    }
    rows.at(-1)!.push(cell.trim())
    return rows.filter((r) => r.some(Boolean))
  }
  const score = (rows: string[][]) => { const n = new Map<number, number>(); for (const r of rows.slice(0, 60)) if (r.length > 1) n.set(r.length, (n.get(r.length) ?? 0) + 1); return Math.max(0, ...n.values()) }
  return [';', ',', '\t', '|'].map(cut).sort((a, b) => score(b) - score(a) || Math.max(...b.map((r) => r.length)) - Math.max(...a.map((r) => r.length)))[0]!
}

/** Montant signé en unités entières. Null si le texte n'est pas un montant, ou porte des centimes en FCFA. */
export function signedAmount(text: string, currency: Currency): number | null {
  let t = text.replace(/[\s\u00a0\u202f'’]/g, '').replace(/(fcfa|cfa|xof|cad|\$ca|ca\$|\$)/gi, '')
  const minus = /^[-−(]|[-−)]$/.test(t)
  t = t.replace(/^[-−+(]+|[-−+)]+$/g, '')
  if (!/^\d[\d.,]*$/.test(t)) return null
  const tail = /[.,](\d{1,2})$/.exec(t), whole = (tail ? t.slice(0, tail.index) : t).replace(/[.,]/g, ''), cents = (tail?.[1] ?? '').padEnd(2, '0')
  if (!DECIMALS[currency] && Number(cents)) return null
  const n = DECIMALS[currency] ? Number(whole + cents) : Number(whole)
  return Number.isSafeInteger(n) && n <= MAX_MINOR ? (minus ? -n : n) : null
}

const parts = (t: string) => /^(\d{1,4})[/.\- ](\d{1,2})[/.\- ](\d{1,4})/.exec(t.trim())
/** Lit toute la colonne avant de décider : un nombre supérieur à 12 dit où est le jour. Sans indice, jour puis mois. */
export function readDates(cells: string[]): (ISODate | null)[] {
  const monthFirst = !cells.some((c) => { const m = parts(c); return m && m[1]!.length < 3 && Number(m[1]) > 12 }) && cells.some((c) => { const m = parts(c); return m && m[1]!.length < 3 && Number(m[2]) > 12 })
  return cells.map((c) => {
    const flat = /^(\d{4})(\d{2})(\d{2})$/.exec(c.trim()), m = parts(c)
    if (!flat && !m) return null
    const [y, mo, d] = flat ? [flat[1]!, flat[2]!, flat[3]!] : m![1]!.length === 4 ? [m![1]!, m![2]!, m![3]!] : [m![3]!, m![monthFirst ? 1 : 2]!, m![monthFirst ? 2 : 1]!]
    const iso = `${y.length === 2 ? '20' + y : y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
    return isDate(iso) ? iso : null
  })
}

const NAMES: [Role, RegExp][] = [['debit', /debit|retrait|withdraw|sortie|depense/], ['credit', /credit|depot|deposit|entree|versement/], ['amount', /montant|amount|somme/], ['label', /libell|descri|intitul|motif|detail|marchand|beneficiaire|payee|operation|transaction|nom/], ['date', /date/]]
/** Trouve la ligne de titres et le rôle des colonnes ; sans titres, les devine d'après le contenu. */
export function readTable(text: string, currency: Currency): Table {
  const all = parseCsv(text), at = all.slice(0, 40).findIndex((r) => r.some((c) => /date/.test(norm(c))) && r.some((c) => /montant|amount|debit|credit|somme/.test(norm(c))))
  const columns: Columns = { date: -1, label: -1, amount: -1, debit: -1, credit: -1 }
  if (at >= 0) {
    all[at]!.forEach((cell, i) => { const t = norm(cell), hit = /date/.test(t) ? 'date' : NAMES.find(([, re]) => re.test(t))?.[0]; if (hit && columns[hit] < 0) columns[hit] = i })
    if (columns.debit >= 0 && columns.credit >= 0) columns.amount = -1
    return { head: all[at]!, rows: all.slice(at + 1), columns }
  }
  const width = Math.max(0, ...all.map((r) => r.length)), cols = Array.from({ length: width }, (_, i) => all.map((r) => r[i] ?? ''))
  const share = (l: string[], ok: (c: string) => boolean) => l.filter((c) => c && ok(c)).length / Math.max(1, l.filter(Boolean).length)
  const isNumber = (i: number) => share(cols[i]!, (c) => signedAmount(c, currency) !== null) > 0.8
  columns.date = cols.findIndex((l) => l.some(Boolean) && share(l, (c) => readDates([c])[0] !== null) > 0.8)
  const numbers = cols.map((_, i) => i).filter((i) => i !== columns.date && cols[i]!.some(Boolean) && isNumber(i))
  const words = cols.map((l, i) => ({ i, n: l.reduce((n, c) => n + (/[a-z]/i.test(c) ? c.length : 0), 0) })).filter((x) => x.i !== columns.date && !numbers.includes(x.i)).sort((a, b) => b.n - a.n)[0]
  columns.label = words?.n ? words.i : -1
  // Deux colonnes jamais remplies ensemble : retraits puis dépôts. Sinon, la première est un montant signé.
  const [a, b] = numbers
  if (a !== undefined && b !== undefined && !all.some((r) => r[a] && r[b])) { columns.debit = a; columns.credit = b } else columns.amount = a ?? -1
  return { head: Array.from({ length: width }, (_, i) => `Colonne ${i + 1}`), rows: all, columns }
}

export interface Line {
  id: string; date: ISODate; label: string
  /** Négatif : sorti du compte. */
  amount: number
  /** Pourquoi la ligne n'est pas proposée. */
  why?: 'déjà saisie' | 'avant l’ouverture du compte' | 'date future'
  /** Catégorie proposée, ou « vers:<compte> » pour un virement interne choisi à la main. Vide : à classer. */
  target: string
}
export interface Reading { lines: Line[]; unread: number }

/** Empreinte stable : la même ligne du même relevé porte toujours le même identifiant, sur tous les appareils. */
function stamp(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677) }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return ((b >>> 0).toString(36) + (a >>> 0).toString(36))
}
/** Écart toléré entre la date de saisie et celle de la banque. */
const SLACK = 3
export function readLines(doc: Doc, account: Account, table: Table, today: ISODate): Reading {
  const { columns: k, rows } = table, dates = readDates(rows.map((r) => r[k.date] ?? '')), at = (r: string[], i: number) => (i < 0 ? null : signedAmount(r[i] ?? '', account.currency))
  const model = train(doc), used = new Map<string, number>(), known = new Set([...doc.entries, ...doc.transfers].map((x) => x.id)), free = [...movements(doc, account.id)]
  let unread = 0
  const lines = rows.flatMap((r, i): Line[] => {
    const debit = at(r, k.debit), credit = at(r, k.credit), amount = k.amount >= 0 ? at(r, k.amount) : credit ? Math.abs(credit) : debit ? -Math.abs(debit) : null, date = dates[i]
    if (!date || !amount) { unread++; return [] }
    const label = ((k.label >= 0 ? r[k.label] : '') || 'Relevé').replace(/\s+/g, ' ').slice(0, 100), key = [account.id, date, amount, norm(label)].join('|'), n = used.get(key) ?? 0
    used.set(key, n + 1)
    const guess = amount < 0 ? model.predict(label)?.id ?? '' : /salaire|paie\b|payroll|salary/.test(norm(label)) ? SALARY : OTHER_INCOME
    return [{ id: 'rel-' + stamp(key + '|' + n), date, label, amount, target: guess }]
  })
  // Chaque mouvement connu n'explique qu'une ligne ; les dates les plus proches d'abord.
  const pairs = lines.flatMap((l) => free.filter((m) => m.amount === l.amount && Math.abs(daysBetween(m.date, l.date)) <= SLACK).map((m) => ({ l, m, gap: Math.abs(daysBetween(m.date, l.date)) }))).sort((a, b) => a.gap - b.gap)
  const taken = new Set<unknown>()
  for (const { l, m } of pairs) if (!taken.has(l) && !taken.has(m)) { taken.add(l); taken.add(m) }
  for (const l of lines) {
    const why: Line['why'] = known.has(l.id) || taken.has(l) ? 'déjà saisie' : l.date > today ? 'date future' : l.date < account.openingDate ? 'avant l’ouverture du compte' : undefined
    if (why) l.why = why
  }
  return { lines, unread }
}

/** Poste reçu par une ligne que personne n'a classée. */
export const fallback = (doc: Doc): string => { const l = live(doc.categories).filter((c) => c.kind === 'depense' && !c.archived); return (l.find((c) => c.id === 'cat-autres') ?? l[0])!.id }
export function addLines(doc: Doc, account: Account, lines: Line[], clock: Clock): Doc {
  const memberId = doc.members.find((m) => m.common && !m.deletedAt)!.id
  return lines.reduce((d, l) => {
    if ([...d.entries, ...d.transfers].some((x) => x.id === l.id)) return d
    const n = Math.abs(l.amount), other = l.target.startsWith('vers:') ? l.target.slice(5) : ''
    if (other) return save(d, 'transfers', { id: l.id, fromId: l.amount < 0 ? account.id : other, toId: l.amount < 0 ? other : account.id, date: l.date, sent: n, fees: 0, received: n, rateSource: '', note: l.label }, clock)
    const categoryId = l.target || fallback(d), c = d.categories.find((x) => x.id === categoryId)!
    return save(d, 'entries', { id: l.id, kind: l.amount < 0 ? 'depense' : 'revenu', title: l.label, amount: n, currency: account.currency, categoryId, memberId, date: l.date, nature: c.nature, obligatory: c.obligatory, unplanned: false, note: '',
      payments: [{ id: l.id, date: l.date, accountId: account.id, amount: n, accountAmount: n, method: 'Autre' }] }, clock)
  }, doc)
}
