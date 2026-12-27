/** Lecture d'un reçu déjà converti en texte : montant payé, date et commerçant. Chaque valeur reste une proposition à vérifier. */
import { parseAmount, type Currency } from './money'
import { addDays, isDate, type ISODate } from './dates'
import { norm } from './classify'

export interface Item { label: string; amount: number }
export interface Receipt {
  amount: number | null; others: number[]; date: ISODate | null; shop: string; currency: Currency | null
  /** Le montant vient d'une ligne « total » sans équivoque. */
  labelled: boolean
  /** La ligne du montant ne porte qu'un nombre, aux chiffres bien groupés. « 2 0060 » ou « 90 OOO » trahissent une lecture abîmée. */
  clean: boolean
  /** Le montant est confirmé par une seconde lecture : somme des articles, espèces moins monnaie, ou total répété. */
  checked: boolean
  /** Articles, seulement si leur somme égale exactement le montant payé ; sinon la liste est vide. */
  items: Item[]
  /** Toutes les lignes portant un prix avant le total, même si leur somme ne le confirme pas. */
  lines: Item[]
  /** Moyen de paiement imprimé. */
  means: 'especes' | 'mobile' | 'banque' | null
}

/** Les confusions habituelles de lecture ne sont corrigées qu'à l'intérieur d'un nombre. */
const repair = (s: string) => s.replace(/(?<=\d[\s.,]?)[oOQ0]{3}(?![\dA-Za-z])/g, '000').replace(/(?<=\d[\s.,]?)[oO](?=[\d\s.,]|$)|(?<=\d)[lI|](?=\d)/g, (c) => (/[oO]/.test(c) ? '0' : '1'))
/** Montants d'une ligne. Au Canada, les cents suivent un point ou une virgule ; en FCFA, point et virgule séparent les milliers. */
function prices(line: string, currency: Currency): number[] {
  const s = repair(line).replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b20\d\d-\d\d-\d\d\b|\b\d{1,2}\s?[:hH]\s?\d{2}(?::\d{2})?\b|\d+(?:[.,]\d+)?\s*%/g, ' ')
  if (currency === 'CAD') return [...s.matchAll(/(?<![\d.,])(\d{1,3}(?:[ ,]\d{3})+|\d{1,6})\s?[.,]\s?(\d{2})(?![\d.,]*\d)/g)].flatMap((m) => parseAmount(`${m[1]!.replace(/[ ,]/g, '')},${m[2]}`, currency) ?? [])
  return [...s.matchAll(/(?<!\d)(\d{1,3}(?:\s?[ .,]\s?\d{3})+(?!\d)|\d{2,8})(?:[.,]0{1,2}(?!\d))?(?!\d)/g)].flatMap((m) => parseAmount(m[1]!.replace(/[\s.,]/g, ''), currency) ?? [])
}
const TOTAL: [RegExp, number][] = [[/net a payer|montant a payer|total a payer|total ttc|montant ttc|total general|grand total|amount due|montant du\b|total du\b/, 5], [/\btotal\b|\bto ?tal\b|\bt0tal\b/, 4], [/\bmontant\b|\bnet\b|\bttc\b|\bmontant paye\b/, 2]]
const NOT = /sous total|sub ?total|soustotal|rendu|monnaie|change due|recu especes|especes|cash|tva|tps|tvq|tvh|hst|gst|pst|qst|remise|rabais|economie|points|articles?\b|total ht\b|hors taxe|solde|avant taxes?|pourboire|tip/

/** Numéros de téléphone, de ticket ou de caisse, dates en toutes lettres : jamais des montants. */
const LABELS = /\b(tel|telephone|phone|ticket|facture|recu n|invoice|caisse|caissiere?|client|table|rccm|ncc|siret|n compte|no|ref|date|bp|rue|avenue|ave|boul|code)\b|\b(janv|fev|mars|avr|mai|juin|juil|aou|sept|oct|nov|dec)[a-z]* 20\d\d\b/

export function readReceipt(raw: string, preferred: Currency, today: ISODate): Receipt {
  const lines = raw.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean), flat = norm(raw)
  const cad = /\b(cad|tps|tvq|tvh|hst|gst|qst|pst|interac|canada)\b/.test(flat) || /\$/.test(raw), xof = /\b(f ?cfa|cfa|xof|orange money|wave|abidjan|cote d ivoire)\b/.test(flat)
  const currency: Currency | null = cad && !xof ? 'CAD' : xof && !cad ? 'XOF' : null, unit = currency ?? preferred
  const scored: { n: number; score: number; line: string }[] = []
  const tidy = (l: string) => { const t = l.match(/\d[\dOoQlI|]*(?:[ .,]{1,3}[\dOoQlI|]+)*/g) ?? []; return t.length === 1 && (unit === 'CAD' ? /^\d{1,3}(?:[ ,]?\d{3})*[.,]\d{2}$/ : /^(?:[1-9]\d{0,2}(?:[ .,]{1,3}\d{3})+|[1-9]\d{1,7})(?:[.,]0{1,2})?$/).test(t[0]!) }
  lines.forEach((l, i) => {
    const t = norm(l), weight = NOT.test(t) ? 0 : TOTAL.find(([re]) => re.test(t))?.[1] ?? 0
    if (!weight && LABELS.test(t)) return
    // Le montant du total se trouve parfois seul sur la ligne suivante.
    const own = prices(l, unit), found = own.length ? own : weight ? prices(lines[i + 1] ?? '', unit) : []
    for (const n of found) if (n > 0) scored.push({ n, score: weight ? weight + i / lines.length : 0, line: own.length ? l : lines[i + 1] ?? '' })
  })
  // Articles : lignes terminées par un prix, avant le premier total.
  const items: Item[] = []
  for (const l of lines) {
    const t = norm(l)
    if (TOTAL.some(([re]) => re.test(t)) && items.length || /sous total|sub ?total/.test(t)) break
    if (NOT.test(t) || LABELS.test(t) || TOTAL.some(([re]) => re.test(t))) continue
    const n = prices(l, unit).at(-1), label = l.replace(/[\d.,]+/g, ' ').replace(/[^\p{L}'’ -]/gu, ' ').replace(/(?:^|\s)(?:x|f|cfa|fcfa|cad)(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim()
    if (n && n > 0 && (label.match(/\p{L}/gu)?.length ?? 0) >= 3) items.push({ label: label.toLowerCase(), amount: n })
  }
  const best = scored.filter((x) => x.score >= 2).sort((a, b) => b.score - a.score || b.n - a.n)[0]
  const plausible = scored.filter((x) => unit === 'CAD' ? x.n <= 2_000_000 : x.n >= 25 && x.n <= 20_000_000)
  const others = [...new Set(plausible.sort((a, b) => b.score - a.score || b.n - a.n).map((x) => x.n))].filter((n) => n !== best?.n).slice(0, 4)

  const added = items.length > 0 && items.reduce((s, x) => s + x.amount, 0) === best?.n
  const on = (re: RegExp) => { const l = lines.find((x) => re.test(norm(x)) && prices(x, unit).length); return l ? prices(l, unit).at(-1)! : 0 }
  const cash = on(/\b(especes|cash)\b/), back = on(/\b(rendu|rendue|monnaie|change due)\b/)
  const checked = !!best && (added || (cash > 0 && cash - back === best.n) || scored.filter((x) => x.n === best.n && x.score >= 2).length > 1)
  const means = /\b(wave|orange money|mtn momo|momo|moov money|mobile money)\b/.test(flat) ? 'mobile' as const : /\b(carte|visa|mastercard|cb|interac|tpe)\b/.test(flat) ? 'banque' as const : /\b(especes|cash)\b/.test(flat) ? 'especes' as const : null

  const dates: ISODate[] = [], push = (y: string, m: string, d: string) => { const x = `${y.length === 2 ? '20' + y : y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; if (isDate(x) && x <= today && x >= addDays(today, -400)) dates.push(x) }
  for (const m of raw.matchAll(/\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) push(m[1]!, m[2]!, m[3]!)
  for (const m of raw.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d|\d\d)\b/g)) push(m[3]!, m[2]!, m[1]!)
  const NAMES = ['janv', 'fev', 'mars', 'avr', 'mai', 'juin', 'juil', 'aou', 'sept', 'oct', 'nov', 'dec']
  for (const m of flat.matchAll(/\b(\d{1,2}) (janv|fev|mars|avr|mai|juin|juil|aou|sept|oct|nov|dec)[a-z]* (20\d\d)\b/g)) push(m[3]!, String(NAMES.indexOf(m[2]!) + 1), m[1]!)
  const shop = lines.slice(0, 6).find((l) => (l.match(/[A-Za-zÀ-ÿ]/g)?.length ?? 0) >= 4 && (l.match(/[A-Za-zÀ-ÿ]/g)!.length / l.length) > 0.6 && !/bienvenue|welcome|ticket|recu|facture|caisse|tel|merci|client/.test(norm(l))) ?? ''
  const clean = shop.replace(/[^\p{L}\p{N}&'’ .-]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
  return { amount: best?.n ?? null, others, date: dates[0] ?? null, shop: clean ? (clean[0]!.toUpperCase() + clean.slice(1)).slice(0, 60) : '', currency, labelled: (best?.score ?? 0) >= 4, clean: !!best && tidy(best.line), checked, items: added ? items : [], lines: items, means }
}
