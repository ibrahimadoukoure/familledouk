/**
 * Assistant du foyer. Il lit une phrase, puis prépare une dépense à vérifier ou répond avec les chiffres du budget.
 * Tout est calculé sur l'appareil par des règles fixes : il n'enregistre rien seul, n'invente aucun montant et n'envoie rien.
 */
import { CURRENCIES, format, LABEL, parseAmount, sum, toInput, type Currency } from './money'
import { addDays, addMonths, daysBetween, isDate, lastDay, monthOf, showDate, showMonth, type ISODate, type Month } from './dates'
import { isSaving, isUnused, LIQUID } from './defaults'
import { disputes } from './disputes'
import { dues } from './commitments'
import { balance, flows, live, SALARY, savingFlows } from './engine'
import { asideText, howForecast, monthEnd } from './forecast'
import { openLeft, quickView } from './quick'
import { norm, terms, train } from './classify'
import { digits } from './spoken'
import type { Account, Doc } from './types'

/* ---------- Montants et dates dans une phrase ---------- */
const NUMBER = /\d{1,3}(?:[ .\u00a0\u202f]\d{3})+(?!\d)(?:,\d{1,2})?|\d+(?:[.,]\d{1,2}(?!\d))?/g
/** « 500 mg » ou « 3 jours » ne sont pas des montants. */
const MEASURE = /^\s*(?:mg|ml|cl|kg|g|gr|litres?|l|cm|m|ans?|jours?|semaines?|mois|%|h|comprim[ée]s?|sachets?|pi[èe]ces?|personnes?)(?![a-zà-ÿ0-9])/i
interface Found { value: number; start: number; end: number; whole: boolean }
export function numbersIn(text: string, currency: Currency): Found[] {
  return [...text.matchAll(NUMBER)].flatMap((m): Found[] => {
    const start = m.index, after = text.slice(start + m[0].length)
    if (MEASURE.test(after)) return []
    const scale = /^\s*(milles?|millions?|k|m)(?![a-zà-ÿ0-9])/i.exec(after), by = !scale ? 1 : /^(millions?|m)$/i.test(scale[1]!) ? 1_000_000 : 1000
    const value = scale ? Math.round(Number(m[0].replace(/[ \u00a0\u202f]/g, '').replace(',', '.')) * by * (currency === 'CAD' ? 100 : 1)) : parseAmount(m[0], currency)
    return value !== null && Number.isSafeInteger(value) ? [{ value, start, end: start + m[0].length + (scale?.[0].length ?? 0), whole: !scale && /^\d{1,2}$/.test(m[0]) }] : []
  })
}
/** Prix d'une phrase. « 2 poulets 8000 » : une petite quantité entière cède la place au plus grand nombre. */
export const amountIn = (text: string, currency: Currency): number | null => { const n = numbersIn(text, currency).filter((x) => x.value > 0); return n.length ? Math.max(...n.map((x) => x.value)) : null }

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'], DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const NAMED = 'janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre'
/** Date citée dans la phrase et phrase sans elle. « hier », « lundi », « le 12 », « 12 décembre », « 12/12 ». */
export function dayIn(text: string, today: ISODate): { date: ISODate | null; rest: string } {
  const cut = (m: RegExpExecArray, date: ISODate) => ({ date, rest: text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length) })
  let m = /\bavant[ -]hier\b/i.exec(text); if (m) return cut(m, addDays(today, -2))
  m = /\bhier\b/i.exec(text); if (m) return cut(m, addDays(today, -1))
  m = /\baujourd[’' ]?hui\b/i.exec(text); if (m) return cut(m, today)
  m = new RegExp(`(?:\\ble\\s+)?\\b(\\d{1,2})(?:er)?\\s+(${NAMED})(?:\\s+(20\\d\\d))?(?![a-zà-ÿ])`, 'i').exec(text)
  const near = (month: number, day: number, year?: string) => { const make = (y: number) => `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, y = Number(year ?? today.slice(0, 4)), d = make(y); return !year && d > today ? make(y - 1) : d }
  if (m) return cut(m, near(MONTHS.indexOf(norm(m[2]!)) + 1, Number(m[1]), m[3]))
  m = /(?:\ble\s+)?\b(\d{1,2})\/(\d{1,2})(?:\/(20\d\d))?\b/i.exec(text); if (m) return cut(m, near(Number(m[2]), Number(m[1]), m[3]))
  m = /\ble\s+(\d{1,2})(?:er)?(?=\s|$|,)(?!\s+\d{3})/i.exec(text)
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31) { const d = `${monthOf(today)}-${m[1]!.padStart(2, '0')}`; return cut(m, d > today ? `${addMonths(monthOf(today), -1)}-${m[1]!.padStart(2, '0')}` : d) }
  m = new RegExp(`(?:\\ble\\s+)?\\b(${DAYS.join('|')})(?:\\s+dernier)?(?![a-zà-ÿ])`, 'i').exec(text)
  if (m) { const back = (new Date(today + 'T00:00:00Z').getUTCDay() - DAYS.indexOf(m[1]!.toLowerCase()) + 7) % 7; return cut(m, addDays(today, -(back || 7))) }
  return { date: null, rest: text }
}
const tidy = (s: string) => { const t = s.replace(/\b(?:f\s?cfa|cfa|xof|cad|francs?|dollars?(?:\s+canadiens?)?)\b|\$\s?(?:ca\b)?/gi, ' ').replace(/(?:^|\s)f(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').replace(/^[\s:,;.-]+|[\s:,;.-]+$/g, '')
  .replace(/^(?:(?:j[’']ai|on a|nous avons)\s+)?(?:ajoute[rz]?|note[rz]?|enregistre[rz]?|achet[ée]|achat(?:\s+de)?|pay[ée]e?s?|d[ée]pens[ée]e?s?)\s+/i, '').replace(/^(?:du|de la|des|de|en|pour|à|a)\s+/i, '').replace(/\s+(?:à|a|de|pour|en|et|chez)$/i, '').trim(); return t ? (t[0]!.toUpperCase() + t.slice(1)).slice(0, 100) : '' }
/** Ce qui reste d'une phrase sans son montant : « Pharmacie doliprane 5000 » donne « Pharmacie doliprane ». */
export function detailIn(text: string, currency: Currency = 'XOF'): string {
  const price = numbersIn(text, currency).filter((x) => x.value > 0).sort((a, b) => b.value - a.value)[0]
  return tidy(price ? text.slice(0, price.start) + ' ' + text.slice(price.end) : text)
}
export const guessCategory = (doc: Doc, text: string): string | null => train(doc).predict(text)?.id ?? null

/* ---------- Réponses ---------- */
/** Dépense proposée. Elle n'existe qu'une fois validée à l'écran. */
export interface Draft { label: string; amount: string; categoryId: string; learned: boolean; date: ISODate }
type Mode = 'spent' | 'due' | 'income' | 'salary' | 'balance' | 'compare' | 'alerts' | 'top' | 'trend' | 'goal' | 'when' | 'whatif' | 'runway' | 'forecast' | 'sim' | 'saved' | 'daily'
export interface Talk { mode: Mode; cat: string | null; months: Month[]; currency: Currency; versus?: Month }
export interface Reply { head: string; items: string[]; foot?: string; talk?: Talk; drafts?: Draft[]
  /** Question hors de portée des calculs locaux : l'écran propose alors le dossier pour une IA externe. */
  beyond?: boolean }

const has = (t: string, words: string) => new RegExp(`\\b(?:${words})\\b`).test(t)
const NOISE = new Set(('solde disponible epargne epargner situation marge argent fin vivre foyer bilan facture charge fixe ci il me comment va porte nos avons dernier derniere derniers ce mois passe precedent compare comparer comparaison difference rapport nous depense depenser paye reste encore payer coute cout detail montant total quel quelle quels quelles est sont si je peux puis pourrais pourrions rajoute mettre mon ma cette que annee semaine depuis moyenne moyen tout toute tous entier entiere global ensemble effectue beaucoup donne montre moi dis combien top principal principaux poste plus gros cher prevision rythme tendance projection evolution hausse baisse augmente augmenter baissent augmentent diminue diminuent diminuer reduit reduire anomalie alerte conseil analyse verifier regler salaire revenu entree recu gagne temps faut faudrait pour atteindre avoir quand objectif seulement environ caisse poche compte puis je on sera serait reste-t-il ai mis part passe ' + MONTHS.join(' ')).split(' ').map((w) => (w.length > 4 ? w.replace(/[sx]$/, '') : w)))

interface Average { months: Month[]; received: number; spent: number }
/** Moyenne des trois derniers mois complets qui contiennent des dépenses. */
function average(doc: Doc, currency: Currency, today: ISODate): Average | null {
  const all = flows(doc).filter((f) => f.currency === currency), t = (m: Month, k: string) => sum(all.filter((f) => f.kind === k && monthOf(f.date) === m).map((f) => f.amount))
  const months = [1, 2, 3, 4, 5, 6].map((n) => addMonths(monthOf(today), -n)).filter((m) => t(m, 'depense') > 0).slice(0, 3)
  return months.length ? { months, received: Math.round(sum(months.map((m) => t(m, 'revenu'))) / months.length), spent: Math.round(sum(months.map((m) => t(m, 'depense'))) / months.length) } : null
}

/** « novembre 2026 », « en 2026 » : une année. « Taxi 2050 » : un prix. */
const YEAR = new RegExp(`(?<=\\b(?:${NAMED}|en|ann[ée]e|an) )(20[2-9]\\d)\\b`, 'i')
/** Mois visés par la phrase : un mois, une année, « les 6 derniers mois », « depuis juin ». */
function monthsIn(t: string, shown: Month, today: ISODate): Month[] | null {
  const now = monthOf(today), range = (a: Month, b: Month) => { const l: Month[] = []; for (let m = a; m <= b && l.length < 24; m = addMonths(m, 1)) l.push(m); return l }
  const year = YEAR.exec(t)?.[1], named = [...t.matchAll(new RegExp(`\\b(${MONTHS.join('|')})\\b`, 'g'))].map((m) => MONTHS.indexOf(m[1]!) + 1)
  const at = (n: number) => { const m = `${year ?? shown.slice(0, 4)}-${String(n).padStart(2, '0')}`; return !year && m > now ? addMonths(m, -12) : m }
  const n = /\b(\d{1,2}) (?:derniers? )?mois\b/.exec(t)?.[1]
  if (n && has(t, 'derniers?|depuis|sur|moyenne') && Number(n) >= 1 && Number(n) <= 24) return range(addMonths(now, 1 - Number(n)), now)
  if (named.length === 1 && has(t, 'depuis')) return range(at(named[0]!), now)
  if (named.length === 2 && has(t, 'entre|de|du')) { const a = at(named[0]!), b = at(named[1]!); return a <= b ? range(a, b) : null }
  if (named.length > 1) return null
  if (named.length) return [at(named[0]!)]
  if (has(t, 'annee derniere|an dernier')) { const y = Number(now.slice(0, 4)) - 1; return range(`${y}-01`, `${y}-12`) }
  if (year || has(t, 'annee|annuel')) { const y = year ?? now.slice(0, 4); return range(`${y}-01`, y === now.slice(0, 4) ? now : `${y}-12`) }
  if (has(t, 'mois dernier|mois precedent|mois passe')) return [addMonths(shown, -1)]
  if (has(t, 'ce mois|mois en cours')) return [now]
  return [shown]
}

/** Les deux mois d'une comparaison : « compare avec novembre » part du mois affiché, « compare octobre et novembre » les prend dans l'ordre du temps. */
function compared(t: string, shown: Month, today: ISODate): [Month, Month] | null {
  if (!has(t, 'compar\\w*|plus que|moins que|difference|par rapport') || has(t, 'depuis|derniers')) return null
  const now = monthOf(today), found = [...t.matchAll(new RegExp(`\\b(?:(${MONTHS.join('|')})(?: (20\\d\\d))?|(?:mois (dernier|precedent|passe)|(ce) mois))\\b`, 'g'))]
  const list = found.map((m) => { if (m[4]) return now; if (m[3]) return addMonths(now, -1); const x = `${m[2] ?? shown.slice(0, 4)}-${String(MONTHS.indexOf(m[1]!) + 1).padStart(2, '0')}`; return !m[2] && x > now ? addMonths(x, -12) : x })
  if (list.length === 2 && list[0] !== list[1]) return list[0]! > list[1]! ? [list[0]!, list[1]!] : [list[1]!, list[0]!]
  if (list.length === 1 && list[0] !== shown && new RegExp(`\\b(?:avec|a|au|contre|que|rapport) (?:au |a |le |en |celles? de |ceux de )?(?:mois de )?${found[0]![0]}`).test(t)) return [shown, list[0]!]
  return null
}

const HELP = 'Essayez « Combien pour la santé ? », « Compare les dépenses », « Combien de temps pour épargner 2 000 000 ? » ou « Taxi 2 500 et courses 15 000 ».'
export function reply(source: Doc, said: string, shown: Month, today: ISODate, last: Talk | null = null): Reply {
  const text = digits(said.trim()), t = norm(text), home = source.settings.displayCurrency
  const need = (item: string, beyond = false): Reply => ({ head: beyond ? 'Hors de mes calculs' : 'Précision nécessaire', items: [item], ...(beyond ? { beyond } : { foot: 'Rien n’a été enregistré.' }) })
  const cad = has(t, 'cad|dollars?|canadiens?') || text.includes('$'), xof = has(t, 'fcfa|cfa|xof|francs?')
  if (cad && xof) return need('Choisissez une seule devise par demande.')
  const follow = !!last && !/\d/.test(t) && /^(et |aussi |le mois dernier|ce mois|mois dernier|pour |en |idem|meme |plutot |detail)/.test(t)
  const currency: Currency = cad ? 'CAD' : xof ? 'XOF' : follow ? last!.currency : home, f = (n: number) => format(n, currency)
  const pair = compared(t, shown, today), asked = pair ? [pair[0]] : monthsIn(t, shown, today)
  if (!asked) return need('Choisissez un mois ou une période, par exemple « depuis septembre » ou « compare novembre ».')
  const months = follow && asked.length === 1 && asked[0] === shown && !has(t, 'ce mois') ? last!.months : asked, month = months.at(-1)!, versus = pair?.[1] ?? (follow && months === last!.months ? last!.versus : undefined)

  const model = train(source), left = terms(text).filter((w) => !NOISE.has(w)).join(' '), guess = left ? model.predict(left) : null
  const cat = guess?.id ?? (follow && !left ? last!.cat : null)
  const asks = said.includes('?') || has(t, 'combien|quels?|quelles?|comment|pourquoi|quand|montre|donne|dis moi|est ce|explique|faut il|peut on|puis je|pouvons nous|compare') || (!/\d/.test(t) && has(t, 'analyse|bilan'))
  const amounts = numbersIn(text.replace(YEAR, ' '), currency), percent = /(\d{1,3}(?:[.,]\d+)?)\s*(?:%|pour ?cents?)/i.exec(text)

  /* Dépenses à noter */
  const plan = has(t, 'si|supposons|simulation|simule|imagine|pourrais|pourrions|aurais|voudrais|voudrions|prevois|peux|peut on|puis je|pouvons nous|envisage|demain')
  const cents = currency === 'XOF' && /\d[.,]\d{1,2}(?!\d)(?!\s*(?:mille|million|k\b))/i.test(text)
  if (!asks && !plan && !percent && cents) return need('Le franc CFA s’écrit sans décimale, par exemple 12 500.')
  if (!asks && !plan && !percent && amounts.length && !has(t, 'temps|epargner|economiser|objectif')) {
    if (has(t, 'a payer|a regler|impayee?s?|prevue?s?|prevoir|pas encore|reserve|a acheter')) return need('S’agit-il d’une dépense à venir ? Commencez par « Si » pour la simuler, ou créez une facture avec le bouton Ajouter.')
    if (has(t, 'salaires?|revenus?|recue?s?|rembours\\w*|tontine|prets?|emprunt|virement|transfert|annule\\w*|supprime\\w*|corrige\\w*|prime|encaisse\\w*|recette|versement|gagne')) return need('Je n’enregistre ici que des dépenses. Utilisez le bouton Ajouter pour un revenu, un virement ou un remboursement.')
    if (/[-−]\s*\d/.test(text.replace(/\d+\s*[-−]\s*\d+/g, ''))) return need('Indiquez un montant positif.')
    if (currency !== home) return need(`Affichez les totaux en ${LABEL[currency]} pour noter cette dépense dans cette devise.`)
    const main = dayIn(text, today), parts: string[] = []
    for (const s of main.rest.split(/\s*(?:[;+\n]|\bet\b|\bpuis\b|,(?!\d))\s*/i).filter((x) => x.trim())) {
      const before = parts.at(-1)
      if (before !== undefined && !amountIn(before, currency)) parts[parts.length - 1] = `${before} et ${s}`
      else if (before !== undefined && !amountIn(s, currency)) parts[parts.length - 1] = `${before} et ${s}`
      else parts.push(s)
    }
    const drafts: Draft[] = []
    for (const part of parts) {
      const own = dayIn(part, today), n = numbersIn(own.rest, currency).filter((x) => x.value > 0), price = amountIn(own.rest, currency), date = own.date ?? main.date ?? (shown === monthOf(today) ? today : lastDay(shown) < today ? lastDay(shown) : today)
      if (!price || n.filter((x) => !(x.whole && x.value < price)).length !== 1) return need('Indiquez un seul montant par dépense, par exemple « Taxi 2 500 et courses 15 000 ».')
      if (!isDate(date) || date > today) return need('Cette date est impossible ou à venir. Une dépense se note à la date de son paiement.')
      const label = detailIn(own.rest, currency), g = model.predict(label)
      if (!label) return need(`Indiquez ce qui a été payé avec ${f(price)}.`)
      drafts.push({ label, amount: toInput(price, currency), categoryId: g?.id ?? '', learned: !!g?.learned, date })
    }
    return { head: '', items: [], drafts }
  }

  /* Questions */
  const doc = currency === home ? source : { ...source, settings: { ...source.settings, displayCurrency: currency } }
  const rising = /augment|hausse|grimp|doubl/.test(t), saving = has(t, 'economiser|epargner|mettre de cote|mettre a cote|objectif d epargne')
  const saved = !amounts.length && !percent && !saving && has(t, 'epargne\\w*|economise\\w*|economies|mis de cote|mis a cote') && !has(t, 'taux|manque|reste\\w*')
  if (!amounts.length && (!cat || has(t, 'puis je|peux|peut on|pouvons')) && has(t, 'acheter|m offrir|nous offrir|financer') && !has(t, 'mieux|ou louer|prets?|credit|emprunt\\w*'))
    return need('Indiquez le prix, par exemple « Si j’achète une voiture à 4 000 000 ». Je le comparerai à la marge prévue. Un apport, un délai ou un prêt demandent un raisonnement plus large : le dossier à copier est fait pour cela.', true)
  const mode: Mode | null = percent && (plan || has(t, 'baisse\\w*|augment\\w*|hausse|diminu\\w*|redui\\w*')) ? 'whatif'
    : has(t, 'combien de (?:temps|mois)|quand|en combien') && amounts.length ? 'when'
      : has(t, 'tenir|sans revenus?|sans salaires?|perte d emploi|perd\\w* (?:son|mon|notre) (?:emploi|travail)') ? 'runway'
        : saving ? 'goal' : saved ? 'saved' : !amounts.length && !cat && has(t, 'par jour|quotidien\\w*|journali\\w*') ? 'daily' : plan && amounts.length ? 'sim'
          : has(t, 'anomalies?|inhabituel\\w*|alertes?|doublons?|derap\\w*|exces|depassements?|depasses?') ? 'alerts'
            : has(t, 'compar\\w*|evolution|difference') || (has(t, 'plus que|moins que|augmente|baisse') && !percent) ? 'compare'
              : has(t, 'previsions?|rythme|fin du mois|fin de mois|finir le mois|projection|estim\\w*') && !cat ? 'forecast'
                : has(t, 'tendance|moyenne|habitude|d habitude') ? 'trend'
                  : has(t, 'top|classement|gros postes?|principa\\w*|plus cher|reduire|repartition|ou part|ou va|ou passe') ? 'top'
                    : has(t, 'salaires?') ? 'salary' : has(t, 'revenus?|entrees?|gagne\\w*|encaisse\\w*|recus?') ? 'income'
                      : has(t, 'a payer|a regler|impayee?s?|factures?|charges fixes|obligations|payer encore|echeances?') ? 'due'
                        : !left && !cat && has(t, 'solde|disponible|bilan|situation|epargne|marge|reste a vivre|il reste|reste il|reste t il|argent|poche|caisse|ai je|avons nous|analyse') ? 'balance'
                          : cat || has(t, 'depens\\w*|paye\\w*|cout\\w*|total|budget|reste') ? 'spent' : follow ? last!.mode : null
  if (mode === 'spent' && left.split(' ').length > 2 && !has(t, 'combien|depens\\w*|paye\\w*|cout\\w*|total|budget|reste')) return need('Cette question demande un raisonnement que mes règles ne savent pas mener.', true)
  if (!mode) return need(HELP, asks && t.split(' ').length > 5)
  const kept: Mode = follow && cat && ['compare', 'trend'].includes(last!.mode) && mode === 'spent' ? last!.mode : follow && mode === 'spent' && !cat && !left ? last!.mode : mode
  if (left && !cat && ['spent', 'compare', 'trend'].includes(kept) && !has(t, 'depens\\w*|total|tout'))
    return need('Je ne reconnais pas ce poste avec certitude. Écrivez son nom exact, ou demandez « Total des dépenses ».', asks && left.split(' ').length > 3)

  const names = new Map(doc.categories.map((c) => [c.id, c])), name = (id: string) => names.get(id)?.name ?? 'Autre', root = (id: string) => names.get(id)?.parentId ?? id
  const all = flows(doc).filter((x) => x.currency === currency), fits = (id: string, of: string | null) => !of || id === of || names.get(id)?.parentId === of
  const pick = (m: Month[], kind: 'depense' | 'revenu', of: string | null = null) => all.filter((x) => x.kind === kind && m.includes(monthOf(x.date)) && fits(x.categoryId, of)), total = (l: { amount: number }[]) => sum(l.map((x) => x.amount))
  const v = quickView(doc, month, today), open = sum(v.lines.map(openLeft)), line = cat ? v.lines.find((l) => l.id === cat) ?? v.lines.find((l) => l.id === root(cat)) : undefined
  const one = months.length === 1, period = one ? showMonth(month) : `${showMonth(months[0]!)} à ${showMonth(month).toLowerCase()}`, title = cat ? name(cat) : 'Dépenses', mean = average(doc, currency, today)
  const others = CURRENCIES.filter((c) => c !== currency && flows(doc).some((x) => x.currency === c && months.includes(monthOf(x.date))))
  const foot = [`${period} · ${LABEL[currency]}`, one && month === monthOf(today) ? 'mois en cours' : '', one && v.budget === 'repris' ? 'enveloppes reprises du dernier budget' : '', others.length ? `montants en ${LABEL[others[0]!]} non compris` : ''].filter(Boolean).join(' · ')
  const open2 = disputes(doc), unsure = open2.length ? ` · ${open2.length > 1 ? `${open2.length} saisies` : 'une saisie'} à départager : montants à confirmer` : ''
  const say = (head: string, items: string[], note = foot): Reply => ({ head, items, foot: note + unsure, talk: { mode: kept, cat, months, currency, ...(versus ? { versus } : {}) } })
  const beside = v.reserved ? `, charges dues hors enveloppe ${f(v.reserved)}` : ''
  const base = mean ? `Moyenne de ${mean.months.length} mois complet${mean.months.length > 1 ? 's' : ''} : ${mean.months.map((m) => showMonth(m).toLowerCase()).join(', ')}. Montants en ${LABEL[currency]} seulement.` : '', noMean = () => say('Historique insuffisant', ['Il faut au moins un mois complet de dépenses pour répondre sans inventer de chiffre.'], LABEL[currency])
  const price = amounts.length ? Math.max(...amounts.map((a) => a.value)) : 0

  switch (kept) {
    case 'when': {
      if (!mean) return noMean()
      const net = mean.received - mean.spent
      if (price <= 0) return need('Indiquez la somme à atteindre.')
      if (net <= 0) return say(`${f(price)} : pas atteignable au rythme actuel`, [`Revenus moyens ${f(mean.received)}, dépenses moyennes ${f(mean.spent)} : il ne reste rien à mettre de côté.`], base)
      const n = Math.ceil(price / net), half = Math.floor(net / 2)
      return say(`${f(price)} en ${n} mois environ`, [`En mettant de côté toute la marge moyenne, ${f(net)} par mois, vous y seriez en ${showMonth(addMonths(monthOf(today), n)).toLowerCase()}.`, ...(half > 0 ? [`Avec la moitié de cette marge, ${f(half)} par mois : ${Math.ceil(price / half)} mois.`] : []), 'Départ de zéro, sans intérêts ni épargne déjà constituée.'], base)
    }
    case 'whatif': {
      if (!mean || !percent) return noMean()
      const share = Number(percent[1]!.replace(',', '.')) * (rising ? 1 : -1), income = !cat && has(t, 'revenus?|salaires?|entrees?')
      const of = income ? mean.received : cat ? Math.round(total(pick(mean.months, 'depense', cat)) / mean.months.length) : mean.spent, delta = Math.round((of * share) / 100)
      const net = mean.received - mean.spent, after = net + (income ? delta : -delta)
      return say(`Marge mensuelle : ${f(after)}`, [`${income ? 'Revenus' : cat ? title : 'Dépenses'} : ${f(of)} par mois en moyenne, ${f(of + delta)} après ${share < 0 ? 'une baisse' : 'une hausse'} de ${percent[1]} %.`, `Marge actuelle ${f(net)} par mois, soit ${after >= net ? 'une amélioration' : 'une perte'} de ${f(Math.abs(after - net))}.`,
        ...(after < 0 ? [`Il faudrait trouver ${f(-after)} par mois pour rester à l’équilibre.`] : []), `Sur un an : ${f((after - net) * 12)}.`], base)
    }
    case 'runway': {
      if (!mean) return noMean()
      const get = (of: (a: Account) => boolean) => sum(live(doc.accounts).filter((a) => a.currency === currency && of(a)).map((a) => balance(doc, a, today))), cash = get((a) => LIQUID.includes(a.type)), put = get(isSaving), aside = get(isUnused), kept2 = put + aside
      const must = Math.round(total(pick(mean.months, 'depense').filter((x) => x.obligatory)) / mean.months.length), n = (d: number) => (d > 0 ? String(Math.round(((cash + kept2) * 10) / d) / 10).replace('.', ',') : '')
      if (cash + kept2 <= 0) return say('Aucune réserve disponible', ['Les comptes courants et l’épargne sont vides ou négatifs.'], base)
      return say(`${n(mean.spent)} mois sans revenu`, [`Réserve : ${f(cash)} sur les comptes courants ${aside ? `${f(put)} d’épargne et ${f(aside)} non utilisés` : `et ${f(put)} d’épargne`}.`, `Dépenses moyennes : ${f(mean.spent)} par mois.`, ...(must > 0 ? [`En ne gardant que les dépenses obligatoires, ${f(must)} par mois : ${n(must)} mois.`] : []), 'Placements non compris.'], base)
    }
    case 'forecast': {
      if (month !== monthOf(today)) return say('Prévision réservée au mois en cours', ['Un mois passé se lit dans le bilan, un mois à venir dans le budget.'])
      const p = monthEnd(doc, today)
      return p.ok ? say(`Dépenses estimées : ${f(p.f.total)}`, [...(p.f.low !== null && p.f.low !== p.f.high ? [`Entre ${f(p.f.low)} et ${f(p.f.high!)} selon le rythme retenu.`] : []), p.f.income > 0 ? `Après ${f(p.f.income)} de revenus${asideText(p.f.transfers, f)}, il resterait ${f(p.f.left)}.` : 'Aucun revenu prévu ni reçu : le reste du mois n’est pas calculé.', howForecast(p.f)]) : say('Prévision impossible pour l’instant', [p.why, `Déjà payé ce mois-ci : ${f(p.spent)}. Charges connues restant à payer : ${f(p.committed)}${p.late ? `, dont ${f(p.late)} en retard` : ''}.`])
    }
    case 'goal': {
      if (v.forecast === null) return say('Budget nécessaire', ['Renseignez les revenus et les enveloppes de ce mois pour estimer la marge.'])
      const gap = price - v.forecast, soft = v.lines.filter((l) => openLeft(l) > 0 && !l.fixed && !names.get(l.id)?.obligatory).sort((a, b) => b.left - a.left).slice(0, 3)
      return say(`Marge prévue : ${f(v.forecast)}`, [`Revenus retenus ${f(v.income)}, dépenses ${f(v.spent)}, enveloppes encore ouvertes ${f(open)}${beside}${asideText(v.transfers, f)}.`,
        ...(price > 0 ? [gap > 0 ? `Il manque ${f(gap)} pour mettre ${f(price)} de côté.` : `Objectif de ${f(price)} tenu, avec ${f(-gap)} de marge restante.`] : []),
        ...(gap > 0 && soft.length ? [`Enveloppes non obligatoires encore ajustables : ${soft.map((l) => `${l.name} ${f(l.left)}`).join(', ')}.`] : []), 'Hors soldes des mois antérieurs.'])
    }
    case 'sim': {
      if (price <= 0) return need('Indiquez un montant positif.')
      if (/rembours|revenu|salaire|pret|virement/.test(t)) return need('La simulation porte sur une dépense. Pour une variation de revenus, écrivez « Si les revenus baissent de 20 % ».')
      if (open2.length) return say('Simulation suspendue', [`${open2.map((x) => `« ${x.name} »`).join(', ')} : deux appareils ont enregistré des montants différents. Choisissez la bonne version dans « Mon mois », puis reposez la question.`])
      // Ce que l'achat retire vraiment : l'enveloppe du poste peut l'absorber, sauf la part déjà promise à ses factures.
      const free = line ? openLeft(line) : 0, due = line?.due ?? 0, beyondLine = price + Math.max(0, free - price, due) - Math.max(free, due)
      const after = v.forecast === null ? null : v.forecast - beyondLine, net = mean ? mean.received - mean.spent : 0
      return say(`Simulation : ${f(price)}`, [line && line.planned > 0 ? `${line.name} : ${line.left >= price ? `${f(line.left - price)} resteraient dans l’enveloppe` : `dépassement de ${f(price - line.left)}`}.` : 'Dépense comptée hors enveloppe.',
        after === null ? 'Sans budget ce mois-ci, la marge ne peut pas être calculée.' : after >= 0 && after < v.doubt ? `À vérifier : il resterait ${f(after)} si les enveloppes prévoient déjà les factures ouvertes du même poste. Si elles prévoient autre chose, il manquerait ${f(v.doubt - after)}.` : after >= 0 ? `Possible : il resterait ${f(after)} une fois toutes les enveloppes dépensées.` : `Cet achat laisserait un manque de ${f(-after)} à la fin du mois.`,
        ...(v.reserved ? [`Ce calcul réserve ${f(v.reserved)} de charges dues qu’aucune enveloppe ne couvre${v.uncovered.length ? ` : ${v.uncovered.slice(0, 3).map((d) => `${d.title} ${f(d.amount)}`).join(', ')}${v.uncovered.length > 3 ? `, et ${v.uncovered.length - 3} autres` : ''}` : ''}.`] : []),
        ...(net > 0 && price * 10 >= net ? [`Il représente ${String(Math.round((price * 10) / net) / 10).replace('.', ',')} mois de votre marge moyenne (${f(net)} par mois).`] : []), 'Aucune dépense n’a été créée.'])
    }
    case 'trend': {
      const list = [1, 2, 3, 4, 5, 6].map((n) => addMonths(monthOf(today), -n)).map((m) => ({ m, n: total(pick([m], 'depense', cat)) })).filter((x) => x.n > 0).slice(0, 3)
      if (list.length < 2) return say(`${title} : tendance`, ['Il faut au moins deux mois passés avec des dépenses, parmi les six derniers.'])
      const avg = Math.round(sum(list.map((x) => x.n)) / list.length), plan2 = cat ? line?.planned : v.planned
      return say(`${title} : ${f(avg)} par mois en moyenne`, [...list.map((x) => `${showMonth(x.m)} : ${f(x.n)}`), ...(plan2 ? [`Budget de ${showMonth(month).toLowerCase()} : ${f(plan2)}, soit ${f(Math.abs(plan2 - avg))} ${plan2 >= avg ? 'au-dessus' : 'en dessous'} de cette moyenne.`] : [])], `Mois complets renseignés · ${LABEL[currency]}`)
    }
    case 'compare': {
      const before = versus ?? addMonths(month, -1), a = total(pick([month], 'depense', cat)), b = total(pick([before], 'depense', cat)), known = pick([before], 'depense', cat).length > 0 && pick([month], 'depense', cat).length > 0
      const moves = cat ? [] : [...new Set([...pick([month], 'depense'), ...pick([before], 'depense')].map((x) => root(x.categoryId)))].map((id) => ({ id, d: total(pick([month], 'depense', id)) - total(pick([before], 'depense', id)) })).filter((x) => x.d).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 3)
      return say(known ? `${title} : ${a === b ? 'stable' : `${f(Math.abs(a - b))} de ${a > b ? 'plus' : 'moins'}`}` : `${title} : comparaison impossible`, [`${showMonth(month)} : ${f(a)}`, `${showMonth(before)} : ${f(b)}`, ...(known && b > 0 ? [`Écart de ${a > b ? '+' : '−'}${Math.round((Math.abs(a - b) * 100) / b)} %.${moves.length ? ` Principaux mouvements : ${moves.map((x) => `${name(x.id)} ${x.d > 0 ? '+' : ''}${f(x.d)}`).join(', ')}.` : ''}`] : known ? [] : ['L’un des deux mois ne contient aucune dépense.']), ...([month, before].includes(monthOf(today)) ? ['Le mois en cours n’est pas terminé : il est comparé à un mois entier.'] : [])])
    }
    case 'alerts': {
      const found: string[] = [], seen = new Set<string>()
      for (const x of pick([month], 'depense').filter((y) => y.amount > 0)) { const k = `${x.date}|${x.categoryId}|${x.amount}`; if (seen.has(k)) found.push(`Doublon possible : ${name(x.categoryId)}, ${f(x.amount)} le ${showDate(x.date)}.`); seen.add(k) }
      for (const l of v.lines) if (l.planned > 0 && l.left < 0) found.push(`${l.name} dépasse son enveloppe de ${f(-l.left)}.`)
      for (const id of new Set(pick([month], 'depense').map((x) => root(x.categoryId)))) {
        const a = total(pick([month], 'depense', id)), past = [1, 2, 3].map((n) => total(pick([addMonths(month, -n)], 'depense', id))).filter((n) => n > 0), avg = past.length ? Math.round(sum(past) / past.length) : 0
        if (past.length >= 2 && a * 10 > avg * 13) found.push(`${name(id)} : ${f(a)}, contre ${f(avg)} en moyenne sur ${past.length} mois.`)
      }
      if (v.outside.length) found.push(`Hors budget : ${v.outside.map((o) => `${name(o.categoryId)} ${f(o.actual)}`).join(', ')}.`)
      return say(found.length ? 'Points à vérifier' : 'Rien d’inhabituel', found.length ? [...new Set(found)] : [pick([month], 'depense').length ? 'Aucun doublon, dépassement ni hausse de plus de 30 %.' : 'Aucune dépense saisie.'])
    }
    case 'top': {
      const g = new Map<string, number>(), spent = pick(months, 'depense'), sumAll = total(spent)
      for (const x of spent) g.set(root(x.categoryId), (g.get(root(x.categoryId)) ?? 0) + x.amount)
      return say(`Principaux postes sur ${f(sumAll)}`, g.size ? [...g].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n]) => `${name(id)} : ${f(n)}${sumAll > 0 ? `, ${Math.round((n * 100) / sumAll)} %` : ''}`) : ['Aucune dépense saisie.'])
    }
    case 'salary': case 'income': {
      const people = live(doc.members), list = pick(months, 'revenu').filter((x) => kept === 'income' || x.categoryId === SALARY || names.get(x.categoryId)?.parentId === SALARY)
      return say(`${kept === 'salary' ? 'Salaires reçus' : 'Entrées reçues'} : ${f(total(list))}`, list.length ? people.flatMap((m) => { const l = list.filter((x) => x.memberId === m.id); return l.length ? [`${m.name} : ${f(total(l))}`] : [] }) : ['Aucune entrée sur cette période.'])
    }
    case 'due': {
      const known = dues(doc, month, today, currency).filter((d) => fits(d.categoryId, cat))
      // Une charge fixe du budget que ni facture ni échéance n'annonce encore reste à prévoir, pour sa seule part non couverte.
      const list = v.lines.filter((l) => (cat ? l.id === line?.id : l.fixed)).map((l) => ({ name: l.name, n: openLeft(l) - (l.due ?? 0) })).filter((l) => l.n > 0)
      if (known.length) {
        const rest = known.slice(6)
        return say(`${cat ? title : 'Factures et charges fixes'} à régler : ${f(sum([...known.map((d) => d.amount), ...list.map((l) => l.n)]))}`, [...known.slice(0, 6).map((d) => `${d.title} : ${f(d.amount)}, ${d.date < today ? 'en retard depuis' : 'pour'} le ${showDate(d.date)}`), ...(rest.length ? [`Et ${rest.length} autre${rest.length > 1 ? 's' : ''} : ${f(sum(rest.map((d) => d.amount)))}`] : []), ...list.map((l) => `${l.name}, prévu au budget : ${f(l.n)}`)])
      }
      if (!v.budget) return say('Aucun budget pour ce mois', ['Je ne peux pas dire ce qui reste à régler. Les factures enregistrées figurent dans Factures et échéances.'])
      return say(list.length ? `${cat ? line!.name : 'Charges fixes'} à régler : ${f(sum(list.map((l) => l.n)))}` : 'Rien à régler', list.length ? list.map((l) => `${l.name} : ${f(l.n)}`) : ['Aucune facture ouverte, échéance ni charge fixe en attente.'])
    }
    case 'saved': {
      const at = lastDay(month) < today ? lastDay(month) : today, moved = savingFlows(doc).filter((x) => x.currency === currency && months.includes(monthOf(x.date!))), put = sum(moved.filter((x) => x.amount > 0).map((x) => x.amount)), out = -sum(moved.filter((x) => x.amount < 0).map((x) => x.amount))
      const held = (of: (a: Account) => boolean) => sum(live(doc.accounts).filter((a) => a.currency === currency && of(a)).map((a) => balance(doc, a, at))), placed = held((a) => a.type === 'placement'), aside = held(isUnused)
      return say(`Épargne versée : ${f(put)}`, [...(out ? [`Retraits : ${f(out)}, soit ${f(put - out)} net.`] : []), `Épargne détenue au ${showDate(at)} : ${f(held(isSaving))}${placed ? `, et ${f(placed)} de placements` : ''}.`, ...(aside ? [`À part, non utilisé : ${f(aside)}.`] : []), ...(moved.length ? [] : ['Aucun virement vers un compte d’épargne ou de placement sur cette période.'])])
    }
    case 'daily': {
      if (month !== monthOf(today)) { const n = total(pick([month], 'depense')), d = Number(lastDay(month).slice(8)); return month > monthOf(today) ? say('Mois à venir', ['Le plafond par jour se calcule sur le mois en cours.']) : say(`${f(Math.round(n / d))} par jour en moyenne`, [`${f(n)} dépensés sur ${d} jours.`]) }
      const days = daysBetween(today, lastDay(month)) + 1, elapsed = Number(today.slice(8)), pace = `Rythme constaté, charges fixes comprises : ${f(Math.round(v.spent / elapsed))} par jour depuis le 1er.`
      if (v.forecast === null) return say('Budget nécessaire', ['Sans budget ce mois-ci, je ne peux pas fixer de plafond par jour.', pace])
      const usable = sum(v.lines.filter((l) => !l.fixed).map((l) => Math.max(0, openLeft(l) - (l.due ?? 0)))), cap = Math.max(0, usable + Math.min(0, v.forecast)), n = `${days} jour${days > 1 ? 's' : ''}`
      return say(cap ? `Jusqu’à ${f(Math.floor(cap / days))} par jour` : 'Plus rien à dépenser par jour', [`${f(usable)} restent dans les enveloppes variables, pour ${n} jusqu’à la fin du mois, aujourd’hui compris.`,
        ...(v.forecast < 0 ? [`La marge prévue est négative : ${f(v.forecast)}. Elle est retirée de ce plafond.`] : v.forecast > 0 ? [`La marge prévue de ${f(v.forecast)} n’est pas comprise dans ce plafond.`] : []), pace])
    }
    case 'balance':
      if (!one) { const a = total(pick(months, 'revenu')), b = total(pick(months, 'depense')); return say(`Entrées moins dépenses : ${f(a - b)}`, [`Entrées reçues : ${f(a)}`, `Dépenses : ${f(b)}`]) }
      return say(`Solde des mouvements du mois : ${f(v.balance)}`, [`Entrées ${f(v.received)}, dépenses ${f(v.spent)}.`, v.forecast === null ? 'Aucun budget pour ce mois : je ne calcule pas de prévision.' : `Enveloppes encore ouvertes : ${f(open)}${beside}. Une fois tout réglé, il resterait ${f(v.forecast)}.`, 'Le solde initial des comptes n’y est pas.'])
    case 'spent': {
      const list = pick(months, 'depense', cat), n = total(list), titles = new Map(doc.entries.map((e) => [e.id, e.title]))
      const rows = one ? [...list].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4).map((x) => `${showDate(x.date)} : ${titles.get(x.ref) ?? name(x.categoryId)}, ${f(x.amount)}`) : months.slice(-12).map((m) => `${showMonth(m)} : ${f(total(pick([m], 'depense', cat)))}`)
      const env = !one ? `Soit ${f(Math.round(n / months.length))} par mois sur ${months.length} mois.` : !cat ? (v.budget ? `Budget ${f(v.planned)}, ${v.planned >= n ? `reste ${f(v.planned - n)}` : `dépassement de ${f(n - v.planned)}`}.` : 'Aucun budget pour ce mois.')
        : line && line.planned > 0 ? `${line.id === cat ? 'Enveloppe' : `Enveloppe « ${line.name} »`} de ${f(line.planned)}, ${line.left < 0 ? `dépassement de ${f(-line.left)}` : `reste ${f(line.left)}`}.` : 'Aucune enveloppe pour ce poste.'
      return say(`${title} : ${f(n)}`, [env, ...(rows.length ? rows : ['Aucun paiement sur cette période.'])])
    }
  }
}
