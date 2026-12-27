/**
 * D'un reçu lu aux dépenses rangées dans leurs postes. Le reçu n'est enregistré seul que si tout concorde ;
 * le moindre doute est nommé et la saisie attend une validation. Chaque part garde sa marque : elle se corrige ou s'annule seule.
 */
import { sum, type Currency } from './money'
import { addMonths, monthOf, type ISODate } from './dates'
import { norm, train } from './classify'
import { live } from './engine'
import { LIQUID } from './defaults'
import { closureOf } from './pots'
import { envelopeOf, isBill, lineOf, quickPay, quickView, undoBatch } from './quick'
import { readReceipt, type Item, type Receipt } from './receipt'
import type { Clock } from './commands'
import type { Doc } from './types'

export interface Part { label: string; amount: number; categoryId: string; learned: boolean; note: string }
export interface Article extends Item { categoryId: string; learned: boolean }
export interface Scan { receipt: Receipt; parts: Part[]
  /** Détail des articles, chacun avec son poste. Vide s'il n'y en a pas au moins deux de lisibles. */
  articles: Article[]
  date: ISODate; accountId: string
  /** Raisons d'attendre une validation. Vide : le reçu peut être enregistré seul. */
  doubts: string[]
  /** À savoir, sans empêcher l'enregistrement. */
  notes: string[]
  /** Total aux chiffres abîmés : il n'est pas proposé, il se saisit d'après la photo. */
  damaged: boolean
  /** Total lu une seule fois : une seconde lecture de l'image peut le confirmer. */
  again: boolean }

/** Postes qu'un article de magasin ne désigne jamais : « eau minérale » n'est pas la facture d'eau. */
const SERVICES = new Set(['logement', 'electricite', 'eau', 'internet', 'menage', 'transport', 'consultations', 'examens', 'abonnements', 'assurances', 'famille', 'social', 'religion', 'loisirs', 'pro', 'frais', 'imprevus', 'ca-chauffage', 'ca-hydro', 'ca-eau', 'ca-impots', 'ca-admin', 'ca-transport'].map((x) => 'cat-' + x))
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Photo d'une liste de dépenses, et non d'un ticket de magasin : loyer, courant ou eau y désignent bien la facture. */
const LIST = /\b(liste|depenses?|charges|factures)\b/

export function planReceipt(doc: Doc, raw: string, currency: Currency, today: ISODate, chosen: string, second?: string): Scan {
  const read = readReceipt(raw, currency, today), model = train(doc), doubts: string[] = [], notes: string[] = []
  const list = read.lines.length > 1 && LIST.test(norm(raw.split('\n').filter((x) => x.trim()).slice(0, 3).join(' ')))
  const lined = sum(read.lines.map((x) => x.amount)), exact = read.items.length > 0
  // Une liste sans total vaut la somme de ses lignes ; elle attend toujours une validation.
  const receipt: Receipt = list && !read.labelled ? { ...read, amount: lined, others: [] } : read
  const root = (id: string) => doc.categories.find((c) => c.id === id)?.parentId ?? id, name = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? ''
  const shop = receipt.shop && !list ? model.predict(receipt.shop) : null
  const guess = (x: Item): Article => { const g = model.predict(x.label); return { ...x, categoryId: g && (list || !SERVICES.has(g.id)) ? g.id : '', learned: !!g?.learned } }
  // Des lignes dont la somme dépasse le total sont mal lues : elles ne servent pas à répartir.
  const usable = exact || (!!receipt.amount && lined <= receipt.amount) ? receipt.lines : []
  const guesses = usable.map(guess)
  // Commerçant inconnu : le poste qui pèse au moins 60 % du reçu le désigne.
  const weight = (id: string) => sum(guesses.filter((g) => g.categoryId && root(g.categoryId) === root(id)).map((g) => g.amount))
  const heavy = [...new Set(guesses.map((g) => g.categoryId).filter(Boolean))].sort((a, b) => weight(b) - weight(a))[0]
  const main = shop?.id ?? (!list && heavy && receipt.amount && weight(heavy) * 10 >= receipt.amount * 6 ? heavy : '')
  // Un reçu peut mélanger plusieurs catégories : chaque article va dans la sienne, le reste suit le poste principal du ticket.
  const day = receipt.date ?? today, groups = new Map<string, Article[]>()
  const articles = guesses.map((g): Article => (g.categoryId && (!main || root(g.categoryId) !== root(main)) ? g : { ...g, categoryId: main || g.categoryId }))
  // Restaurant, clinique, facture : tout le ticket relève du même poste, quels que soient les mots de ses lignes.
  const several = !(shop && SERVICES.has(shop.id)) && new Set(articles.map((a) => a.categoryId)).size > 1
  if (several) for (const a of articles) if (a.categoryId !== main) groups.set(a.categoryId, [...(groups.get(a.categoryId) ?? []), a])
  const apart = [...groups].map(([categoryId, l]): Part => ({ categoryId, amount: sum(l.map((x) => x.amount)), learned: l.some((x) => x.learned), label: capital(l.map((x) => x.label).join(', ')).slice(0, 100), note: list ? '' : receipt.shop }))
  const top = raw.split('\n').filter((x) => x.trim()).slice(0, 4).join(' '), hint = main || several ? null : list ? guesses.find((g) => g.categoryId) && { id: guesses.find((g) => g.categoryId)!.categoryId, learned: false } : model.predict(top), rest = (receipt.amount ?? 0) - sum(apart.map((p) => p.amount))
  const parts: Part[] = [...(rest > 0 || !apart.length ? [{ label: receipt.shop || 'Reçu', amount: rest, categoryId: main || hint?.id || '', learned: !!(shop?.learned ?? hint?.learned), note: '' }] : []), ...apart]
  if (list && !read.labelled) doubts.push('cette liste n’a pas de total')
  else if (several && !exact) doubts.push('la somme des articles lus ne donne pas le total')
  const lost = main ? guesses.filter((g) => !g.categoryId) : []
  if (several && lost.length) notes.push(`Rangé avec ${name(main)}, faute d’être reconnu : ${lost.map((g) => g.label).join(', ')}.`)

  const date = day, month = monthOf(date)
  const open = live(doc.accounts).filter((a) => !a.archived && a.currency === currency && LIQUID.includes(a.type) && a.openingDate <= date)
  const same = receipt.means ? open.filter((a) => a.type === receipt.means) : [], preferred = open.find((a) => a.id === chosen) ?? open[0]
  const account = preferred?.type === receipt.means || same.length !== 1 ? preferred : same[0]

  const damaged = !(list && !read.labelled) && !!receipt.amount && !receipt.checked && (!receipt.clean || (currency === 'XOF' && receipt.amount < 100))
  if (list && !read.labelled) { /* déjà signalé */ } else if (!receipt.amount || !receipt.labelled) doubts.push('le total n’est pas lu avec certitude')
  else if (!receipt.checked) {
    // Un chiffre mal lu ne se voit pas : le total doit être confirmé par le ticket lui-même ou par une seconde lecture.
    if (damaged) doubts.push('les chiffres du total sont abîmés')
    else if (second === undefined) doubts.push('le total n’est lu qu’une fois')
    else if (readReceipt(second, currency, today).amount !== receipt.amount) doubts.push('deux lectures du total donnent des montants différents')
  }
  if (receipt.currency && receipt.currency !== currency) doubts.push('la devise diffère de celle de l’écran')
  if (several ? parts.some((p) => !p.categoryId) : !main) doubts.push(several ? 'un article n’a pas de poste' : hint ? 'le poste est proposé sans certitude' : 'le poste n’est pas reconnu')
  if (!account) doubts.push('aucun compte n’était ouvert à cette date')
  if (month < addMonths(monthOf(today), -1)) doubts.push('la date est ancienne')
  if (closureOf(doc, month)) doubts.push('ce mois est déjà clôturé')
  for (const p of parts) if (p.categoryId && p.amount > 0) {
    if (live(doc.entries).some((e) => e.currency === currency && e.payments.some((x) => x.date === date && x.amount === p.amount) && (e.categoryId === p.categoryId || e.title === p.label))) doubts.push('une dépense identique existe déjà à cette date')
    const line = envelopeOf(doc, p.categoryId, month, today)
    if (apart.length && line.planned <= 0 && quickView(doc, month, today).budget) doubts.push(`${name(p.categoryId)} n’a pas de montant prévu ce mois`)
    if (line.planned > 0 && p.amount > line.left) doubts.push(`le montant dépasse ce qui reste pour ${line.name}`)
  }
  if (!receipt.date) notes.push('Date non lue : celle d’aujourd’hui est utilisée.')
  if (apart.length && exact) notes.push('Reçu réparti entre plusieurs postes, car la somme des articles égale le total.')
  return { receipt, parts, articles: articles.length > 1 && !damaged && !(shop && SERVICES.has(shop.id)) ? [...articles, ...(receipt.amount! > sum(articles.map((a) => a.amount)) ? [{ label: 'Reste non détaillé', amount: receipt.amount! - sum(articles.map((a) => a.amount)), categoryId: main, learned: false }] : [])] : [], date, accountId: account?.id ?? '', doubts: [...new Set(doubts)], notes, damaged, again: second === undefined && !receipt.checked && receipt.labelled && receipt.clean }
}

/** Articles regroupés par poste, après les choix de l'utilisateur. */
export function partsOf(articles: Article[], shop: string): Part[] {
  const groups = new Map<string, Article[]>()
  for (const a of articles) groups.set(a.categoryId, [...(groups.get(a.categoryId) ?? []), a])
  return [...groups].map(([categoryId, l]) => ({ categoryId, amount: sum(l.map((x) => x.amount)), learned: false, label: capital(l.map((x) => x.label).join(', ')).slice(0, 100), note: shop }))
}

export interface Kept extends Part { batch: string; date: ISODate; accountId: string }
/** Enregistre une part, en remplaçant celle que `was` désigne. Une facture attendue, payée moins cher, est soldée. */
export function savePart(doc: Doc, p: Kept, clock: Clock, was?: string): Doc {
  const from = was ? undoBatch(doc, was, clock) : doc, month = monthOf(p.date), line = lineOf(from, p.categoryId, month, clock.today)
  return quickPay(from, line, { month, amount: p.amount, accountId: p.accountId, date: p.date, detail: p.label, note: p.note, batch: p.batch, final: isBill(line) && line.planned > 0 && line.paid + p.amount < line.planned }, clock)
}
