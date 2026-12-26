/**
 * Montants : entiers en unité minimale de la devise (franc pour XOF, cent pour CAD).
 * Aucun calcul en virgule flottante : les conversions passent par BigInt.
 */
export type Currency = 'XOF' | 'CAD'
export const CURRENCIES: Currency[] = ['XOF', 'CAD']
export const DECIMALS: Record<Currency, number> = { XOF: 0, CAD: 2 }
export const LABEL: Record<Currency, string> = { XOF: 'FCFA', CAD: '$ CA' }
export type Money = { amount: number; currency: Currency }

/** Plafond de saisie : 1 000 milliards d'unités, très en deçà de Number.MAX_SAFE_INTEGER. */
export const MAX_MINOR = 999_999_999_999
const RATE_SCALE = 1_000_000n

export function sum(values: number[]): number {
  const total = values.reduce((a, b) => a + b, 0)
  if (!Number.isSafeInteger(total)) throw new Error('Total hors limites')
  return total
}

/**
 * Lit « 12 500 », « 85,25 » ou « 85.25 ». Le franc n'a pas de décimales : « 15.000 » y vaut quinze mille.
 * Renvoie null si la saisie est ambiguë ou trop précise pour la devise.
 */
export function parseAmount(text: string, currency: Currency): number | null {
  let clean = text.trim().replace(/[\s\u00a0\u202f]/g, '')
  if (!DECIMALS[currency] && /^-?\d{1,3}([.,])\d{3}(\1\d{3})*$/.test(clean)) clean = clean.replace(/[.,]/g, '')
  const m = /^(-?)(\d{1,13})(?:[.,](\d+))?$/.exec(clean)
  if (!m) return null
  const digits = DECIMALS[currency]
  const fraction = m[3] ?? ''
  if (fraction.length > digits) return null
  const minor = Number(m[2]! + fraction.padEnd(digits, '0'))
  if (minor > MAX_MINOR) return null
  return m[1] && minor ? -minor : minor
}

/** Sépare les milliers d'un montant en cours de frappe. Une saisie inhabituelle (« 15.000 », lettres) reste telle quelle : parseAmount tranche. */
export function groupTyped(text: string, currency: Currency): string {
  const m = (DECIMALS[currency] ? /^(-?)(\d+)([.,]\d*)?$/ : /^(-?)(\d+)$/).exec(text.replace(/[\s\u00a0\u202f]/g, ''))
  return m ? m[1]! + m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f') + (m[3] ?? '') : text
}

/** Forme éditable d'un montant, relue à l'identique par parseAmount. */
export function toInput(minor: number, currency: Currency): string {
  const digits = DECIMALS[currency]
  if (!digits) return String(minor)
  const abs = String(Math.abs(minor)).padStart(digits + 1, '0')
  return `${minor < 0 ? '-' : ''}${abs.slice(0, -digits)},${abs.slice(-digits)}`
}

export function format(minor: number, currency: Currency): string {
  const digits = DECIMALS[currency]
  const [int, frac] = toInput(Math.abs(minor), currency).split(',')
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f')
  return `${minor < 0 ? '−' : ''}${grouped}${digits ? ',' + frac : ''}\u00a0${LABEL[currency]}`
}

/** Taux exprimé en XOF pour 1 CAD, 6 décimales au plus. Conservé en texte pour rester exact. */
export function parseRate(text: string): string | null {
  const clean = text.trim().replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  if (!/^\d{1,6}(\.\d{1,6})?$/.test(clean) || Number(clean) <= 0) return null
  return clean
}

/**
 * Lit un taux tel qu'il est copié d'un convertisseur : « 427,11578489 » ou « 1,00 CAD = 427,11578489 XOF ».
 * Au-delà de six décimales, il est arrondi au plus proche. Un taux inversé (1 FCFA = … $ CA) est signalé, jamais retourné d'office.
 */
export function readRate(text: string): { rate: string } | { error: 'illisible' | 'inverse' } {
  const parts = text.split('=')
  if (parts.length > 2) return { error: 'illisible' }
  if (parts.length === 2 && /XOF|CFA/i.test(parts[0]!)) return { error: 'inverse' }
  if (parts.length === 2 && !/^\s*1([.,]0+)?\s*(CAD|\$\s*CA|\$|dollars? canadiens?)\s*$/i.test(parts[0]!)) return { error: 'illisible' }
  const clean = parts.at(-1)!.replace(/XOF|F\s?CFA|francs? CFA/i, '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  const m = /^(\d{1,6})(?:\.(\d{1,20}))?$/.exec(clean)
  if (!m) return { error: 'illisible' }
  const f = (m[2] ?? '').padEnd(7, '0'), micro = BigInt(m[1]! + f.slice(0, 6)) + (f[6]! >= '5' ? 1n : 0n)
  if (micro === 0n) return { error: 'illisible' }
  if (micro < 1_000_000n) return { error: 'inverse' }
  const s = micro.toString().padStart(7, '0'), dec = s.slice(-6).replace(/0+$/, '')
  return { rate: s.slice(0, -6) + (dec && '.' + dec) }
}

function scaledRate(rate: string): bigint {
  const [i, f = ''] = rate.split('.')
  return BigInt(i! + f.padEnd(6, '0'))
}

/** Division entière arrondie au plus proche, moitié en s'éloignant de zéro. */
function divRound(n: bigint, d: bigint): bigint {
  const neg = n < 0n
  const abs = neg ? -n : n
  const q = (2n * abs + d) / (2n * d)
  return neg ? -q : q
}

/** Conversion indicative. `rate` = XOF pour 1 CAD. */
export function convert(minor: number, from: Currency, to: Currency, rate: string): number {
  if (from === to) return minor
  const r = scaledRate(rate)
  const n = BigInt(minor)
  const out =
    from === 'CAD' ? divRound(n * r, 100n * RATE_SCALE) : divRound(n * 100n * RATE_SCALE, r)
  const value = Number(out)
  if (!Number.isSafeInteger(value)) throw new Error('Conversion hors limites')
  return value
}

/** Taux réellement obtenu lors d'un change, en XOF pour 1 CAD, à 6 décimales. Null si montants nuls. */
export function effectiveRate(xof: number, cadCents: number): string | null {
  if (xof <= 0 || cadCents <= 0) return null
  const scaled = divRound(BigInt(xof) * 100n * RATE_SCALE, BigInt(cadCents)).toString().padStart(7, '0')
  return `${scaled.slice(0, -6)}.${scaled.slice(-6)}`.replace(/\.?0+$/, '')
}
