/** Dates civiles « AAAA-MM-JJ » et mois « AAAA-MM », sans heure : aucune dérive de fuseau. */
export type ISODate = string
export type Month = string

export function todayIn(timezone: string, now: Date = new Date()): ISODate {
  return now.toLocaleDateString('sv-SE', { timeZone: timezone })
}

const utc = (d: ISODate) => new Date(d + 'T00:00:00Z')
const iso = (d: Date) => d.toISOString().slice(0, 10)

export function isDate(v: unknown): v is ISODate {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = utc(v)
  return !Number.isNaN(d.getTime()) && iso(d) === v && v >= '1950-01-01' && v <= '2150-12-31'
}
export const isMonth = (v: unknown): v is Month => typeof v === 'string' && isDate(v + '-01')

export const monthOf = (d: ISODate): Month => d.slice(0, 7)
export function addDays(d: ISODate, n: number): ISODate {
  const x = utc(d)
  x.setUTCDate(x.getUTCDate() + n)
  return iso(x)
}
export const daysBetween = (a: ISODate, b: ISODate) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000)

export function addMonths(m: Month, n: number): Month {
  const [y, mo] = m.split('-').map(Number)
  const i = y! * 12 + mo! - 1 + n
  return `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`
}
export const monthsBetween = (a: Month, b: Month) => {
  const [y1, m1] = a.split('-').map(Number)
  const [y2, m2] = b.split('-').map(Number)
  return (y2! - y1!) * 12 + m2! - m1!
}
export const lastDay = (m: Month): ISODate => addDays(addMonths(m, 1) + '-01', -1)

/** Ajoute des mois en gardant le jour d'origine, ramené au dernier jour si le mois est plus court. */
export function shiftDate(anchor: ISODate, months: number): ISODate {
  const m = addMonths(monthOf(anchor), months)
  const end = lastDay(m)
  const d = `${m}-${anchor.slice(8)}`
  return d > end ? end : d
}

export const showDate = (d: ISODate) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
export function showMonth(m: Month): string {
  const s = utc(m + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return s.charAt(0).toUpperCase() + s.slice(1)
}
