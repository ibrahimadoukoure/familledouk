import { useState } from 'react'
import { ArrowLeftRight, BanknoteArrowDown, BanknoteArrowUp, CalendarClock, ReceiptText, Target, type LucideIcon } from 'lucide-react'
import { DECIMALS, effectiveRate, format, LABEL, parseAmount, readRate, sum, toInput, type Currency } from '../domain/money'
import { isDate, monthOf, showDate, showMonth, type Month } from '../domain/dates'
import { ACCOUNT_TYPES, FREQUENCIES, LIQUID, METHODS } from '../domain/defaults'
import { balance, live, paidAmount, refundedAmount, remaining } from '../domain/engine'
import { setSettings, InvalidError, paymentsFor, remove, restore, save, type PayMode } from '../domain/commands'
import { carryForward, HEALTH, HEALTH_START, lacksHealth, laterBudgets } from '../domain/start'
import { findBudget, proposeBudget, reviseBudget } from '../domain/budget'
import { changeAmount, entryFrom, type Planned } from '../domain/recurring'
import type { Account, AccountType, Category, CollectionName, Entry, Errors, Frequency, Goal, Payment, Rate, Recurring, Transfer } from '../domain/types'
import { CategoryIcon, iconName, ICONS } from './icons'
import { accountOptions, Amount, categoryOptions, Check, Choice, Field, History, memberOptions, Pick, Sheet, Text, useSubmit } from './kit'
import { ask } from './ask'
import { RATE_SOURCES } from '../domain/sources'
import { useApp } from './state'

const CUR: [string, string][] = [['XOF', 'FCFA (XOF)'], ['CAD', 'Dollar canadien (CAD)']]
const METHOD_OPTIONS = METHODS.map((m): [string, string] => [m, m])
/** Lit un montant ou inscrit l'erreur : la saisie reste à l'écran. */
function read(text: string, c: Currency, key: string, errors: Errors): number {
  const n = parseAmount(text, c)
  if (n === null) errors[key] = text.trim() ? `Montant illisible. ${DECIMALS[c] ? 'Deux décimales au plus' : 'Le FCFA s’écrit sans décimale'}, par exemple ${DECIMALS[c] ? '85,25' : '12 500'}.` : 'Indiquez un montant.'
  return n ?? 0
}
const guard = (errors: Errors) => { if (Object.keys(errors).length) throw new InvalidError(errors) }

export function DeleteButton({ name, id, label = 'Supprimer' }: { name: CollectionName; id: string; label?: string }) {
  const { mutate, close } = useApp(), [error, setError] = useState('')
  return <><button type="button" className="danger" onClick={async () => {
    const e = await mutate((d, c) => remove(d, name, id, c), 'Mis à la corbeille.', undefined, () => void mutate((d, c) => restore(d, name, id, c), 'Fiche restaurée.'))
    if (e) setError(Object.values(e)[0]!); else close()
  }}>{label}</button>{error && <small role="alert" className="error">{error}</small>}</>
}

/** Dépense, facture ou revenu. */
export function EntryForm({ kind, entry, planned, preset }: { kind: 'depense' | 'revenu'; entry?: Entry; planned?: Planned; preset?: { categoryId?: string; memberId?: string; due?: string; mode?: PayMode } }) {
  const { doc, today, show } = useApp()
  const { errors, setErrors, busy, run } = useSubmit()
  const income = kind === 'revenu'
  const from = entry ?? (planned ? entryFrom(planned) : undefined)
  const pays = entry?.payments ?? [], many = pays.length > 1, only = pays[0]
  const accounts = accountOptions(doc, only?.accountId)
  const lastAccount = [...live(doc.entries)].reverse().find((e) => e.payments.length && e.kind === kind)?.payments[0]
  const firstCat = from?.categoryId ?? preset?.categoryId ?? (income ? 'rev-1' : '')
  const cat0 = doc.categories.find((c) => c.id === firstCat)
  const defaultAccount = only?.accountId ?? planned?.recurring.accountId ?? (accounts.some(([id]) => id === lastAccount?.accountId) ? lastAccount!.accountId : accounts[0]?.[0] ?? '')
  const paidFrom = doc.accounts.find((a) => a.id === only?.accountId)
  const seeded = only && entry && paidFrom && paidFrom.currency !== entry.currency ? toInput(only.accountAmount, paidFrom.currency) : ''
  const [f, setF] = useState({
    title: from?.title ?? '', currency: from?.currency ?? doc.accounts.find((a) => a.id === defaultAccount)?.currency ?? doc.settings.displayCurrency as Currency,
    amount: from ? toInput(from.amount, from.currency) : '', categoryId: firstCat,
    memberId: from?.memberId ?? preset?.memberId ?? (income ? live(doc.members).find((m) => !m.common)?.id : live(doc.members).find((m) => m.common)?.id) ?? '',
    date: from ? from.date > today && planned ? today : from.date : today, due: from?.due ?? preset?.due ?? '',
    nature: from?.nature ?? cat0?.nature ?? 'variable', obligatory: from?.obligatory ?? cat0?.obligatory ?? false, unplanned: from?.unplanned ?? false,
    note: from?.note ?? '', repeat: '',
    mode: (entry ? (remaining(entry) <= 0 ? 'payee' : only ? 'partielle' : 'impayee') : preset?.mode ?? 'payee') as string,
    paid: only && entry ? toInput(only.amount, entry.currency) : '', payDate: only?.date ?? today, accountId: defaultAccount,
    accountAmount: seeded, method: only?.method ?? planned?.recurring.method ?? lastAccount?.method ?? 'Espèces',
  })
  const acc = doc.accounts.find((a) => a.id === f.accountId)
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const cross = !!acc && acc.currency !== f.currency
  // Raccourcis : les catégories les plus utilisées, complétées par les plus courantes.
  const [shortcuts] = useState(() => {
    const used = new Map<string, number>(), usable = (id: string) => doc.categories.some((c) => c.id === id && c.kind === kind && !c.archived && !c.deletedAt)
    for (const e of live(doc.entries)) if (e.kind === kind) used.set(e.categoryId, (used.get(e.categoryId) ?? 0) + 1)
    const common = income ? ['rev-1', 'rev-2', 'rev-4', 'rev-9'] : ['marche', 'alimentation', 'eau', 'electricite', 'sante', 'carburant', 'divers', 'imprevus'].map((x) => 'cat-' + x)
    return [...new Set([...[...used].sort((a, b) => b[1] - a[1]).map(([id]) => id), ...common])].filter(usable).slice(0, income ? 4 : 8)
  })
  const pickCategory = (id: string) => {
    const c = doc.categories.find((x) => x.id === id)
    setF((x) => ({ ...x, categoryId: id, ...(c && !entry && !planned ? { nature: c.nature, obligatory: c.obligatory } : {}) }))
  }
  const again = () => { setErrors({}); setF((x) => ({ ...x, amount: '', title: '', note: '', paid: '', accountAmount: '', repeat: '', unplanned: false })) }
  const submit = (after?: () => void) => run((d, clock) => {
    const e: Errors = {}
    const amount = read(f.amount, f.currency, 'amount', e)
    const part = !many && f.mode === 'partielle' ? read(f.paid, f.currency, 'paid', e) : 0
    const real = !many && f.mode !== 'impayee' && cross ? read(f.accountAmount, acc!.currency, 'accountAmount', e) : 0
    if (!many && f.mode !== 'impayee' && !acc) e.accountId = 'Choisissez un compte, ou créez-en un dans l’onglet Comptes.'
    if (!f.categoryId) e.categoryId = 'Choisissez une catégorie.'
    guard(e)
    const payments = paymentsFor(pays, f.mode as PayMode, amount, { date: f.payDate, accountId: f.accountId, amount: part, accountAmount: real, method: f.method }, !cross)
    const title = f.title.trim() || d.categories.find((c) => c.id === f.categoryId)!.name
    const draft = { ...(entry ? { id: entry.id } : {}), kind, title, amount, currency: f.currency, categoryId: f.categoryId, memberId: f.memberId, date: f.date,
      ...(f.due ? { due: f.due } : {}), nature: f.nature, obligatory: f.obligatory, unplanned: f.unplanned, payments, note: f.note.trim(), ...(entry?.refunds?.length ? { refunds: entry.refunds } : {}),
      ...(from?.recurringId ? { recurringId: from.recurringId, occurrence: from.occurrence!, expected: from.expected! } : {}) }
    if (!f.repeat) return save(d, 'entries', draft, clock)
    const id = crypto.randomUUID(), start = f.due || f.date
    const next = save(d, 'recurring', { id, kind, title, amount, currency: f.currency, categoryId: f.categoryId, memberId: f.memberId, accountId: f.accountId, method: f.method,
      frequency: f.repeat as Frequency, every: 1, unit: 'mois', start, nature: f.nature, obligatory: f.obligatory, skipped: [], archived: false, note: '' }, clock)
    return save(next, 'entries', { ...draft, recurringId: id, occurrence: start, expected: amount }, clock)
  }, entry ? 'Correction enregistrée.' : income ? 'Revenu enregistré.' : 'Dépense enregistrée.', after)

  return (
    <Sheet title={entry ? `Modifier : ${entry.title}` : planned ? `${planned.recurring.title} du ${showDate(planned.date)}` : income ? 'Nouveau revenu' : 'Nouvelle dépense ou facture'}
      submit="Enregistrer" onSubmit={() => submit()} errors={errors} busy={busy} danger={entry && <DeleteButton name="entries" id={entry.id} />}
      extra={!entry && !planned && <button type="button" className="soft" disabled={busy} onClick={() => submit(again)}>Enregistrer et continuer</button>}>
      {planned && <p>Montant prévu : {format(planned.amount, planned.recurring.currency)}. Indiquez le montant réel.</p>}
      <div className={'amount' + (income ? ' in' : '')}>
        <Amount label="Montant" name="amount" currency={f.currency} value={f.amount} set={set('amount')} errors={errors} />
        <Choice legend="Devise" name="currency" value={f.currency} set={(v) => { set('currency')(v); setErrors({}) }} options={(many || planned ? [f.currency] : ['XOF', 'CAD'] as const).map((c): [string, string] => [c, LABEL[c]])} />
      </div>
      {!entry && !planned && <div className="chips" role="group" aria-label="Raccourcis">{shortcuts.map((id) => <button type="button" key={id} aria-pressed={f.categoryId === id} onClick={() => pickCategory(id)}><CategoryIcon doc={doc} id={id} />{doc.categories.find((c) => c.id === id)!.name}</button>)}</div>}
      <Pick label={income ? 'Source' : 'Catégorie'} name="categoryId" value={f.categoryId} set={pickCategory} errors={errors} empty="Choisir" options={categoryOptions(doc, kind, from?.categoryId)} />
      <Text label="Intitulé (facultatif)" name="title" value={f.title} set={set('title')} errors={errors} hint="Vide : le nom de la catégorie est repris." />
      <Choice legend={income ? 'Bénéficiaire' : 'Personne'} name="memberId" value={f.memberId} set={set('memberId')} options={memberOptions(doc)} />
      <Text label={income ? 'Date prévue' : 'Date de la dépense'} name="date" type="date" value={f.date} set={set('date')} errors={errors} />
      {many ? <p className="note">{pays.length} paiements enregistrés, total {format(paidAmount(entry!), entry!.currency)}. Modifiez-les ci-dessous.</p> : <>
        <Choice legend={income ? 'Encaissement' : 'Paiement'} name="mode" value={f.mode} set={set('mode')} options={income ? [['payee', 'Encaissé'], ['partielle', 'En partie'], ['impayee', 'Attendu']] : [['payee', 'Payée'], ['partielle', 'En partie'], ['impayee', 'À payer']]} />
        {f.mode !== 'impayee' && <>
          {f.mode === 'partielle' && <Amount label={income ? 'Montant reçu' : 'Montant payé'} name="paid" currency={f.currency} value={f.paid} set={set('paid')} errors={errors} />}
          <Pick label="Compte" name="accountId" value={f.accountId} set={set('accountId')} errors={errors} empty={accounts.length ? undefined : 'Aucun compte'} options={accounts} />
          {cross && <Amount label={income ? 'Montant crédité sur le compte' : 'Montant débité du compte'} name="accountAmount" currency={acc!.currency} value={f.accountAmount} set={set('accountAmount')} errors={errors} hint="Montant réel lu sur votre relevé, pas une estimation." />}
          <div className="two">
            <Text label={income ? 'Reçu le' : 'Payé le'} name="payDate" type="date" value={f.payDate} set={set('payDate')} errors={errors} />
            <Pick label="Moyen de paiement" name="method" value={f.method} set={set('method')} options={METHOD_OPTIONS} />
          </div>
        </>}
        {f.mode !== 'payee' && !income && <Text label="Échéance" name="due" type="date" value={f.due} set={set('due')} errors={errors} hint="Vide : la date de la dépense sert d’échéance." />}
      </>}
      <details open={!!errors.due}><summary>Plus de détails</summary>
        {!income && <>
          <Choice legend="Type" name="nature" value={f.nature} set={set('nature')} options={[['fixe', 'Fixe'], ['variable', 'Variable']]} />
          <Check label="Dépense obligatoire" value={f.obligatory} set={set('obligatory')} />
          <Check label="Dépense imprévue" value={f.unplanned} set={set('unplanned')} />
          {(f.mode === 'payee' || many) && <Text label="Échéance (facultative)" name="due" type="date" value={f.due} set={set('due')} errors={errors} />}
        </>}
        {!entry && !planned && <Pick label="Répéter" name="repeat" value={f.repeat} set={set('repeat')} empty="Une seule fois" options={Object.entries(FREQUENCIES).filter(([k]) => k !== 'perso') as [string, string][]} hint="Les échéances suivantes seront proposées, jamais payées automatiquement." />}
        <Text label="Note" name="note" value={f.note} set={set('note')} max={300} />
      </details>
      {entry && <div className="payments"><div className="sub"><h3>{income ? 'Encaissements' : 'Paiements'}</h3>
        {remaining(entry) > 0 && <button type="button" className="soft" onClick={() => show(<PayForm key="p" entry={entry} />)}>Ajouter un paiement</button>}</div>
        {!pays.length && <p>Aucun.</p>}
        {pays.map((p) => <button type="button" className="line" key={p.id} onClick={() => show(<PayForm key={p.id} entry={entry} payment={p} />)}>
          <span><b>{showDate(p.date)}</b><small>{doc.accounts.find((a) => a.id === p.accountId)?.name} · {p.method}</small></span><strong>{format(p.amount, entry.currency)}</strong></button>)}
        <p>Reste : <b>{format(remaining(entry), entry.currency)}</b></p>
        {!income && paidAmount(entry) > 0 && <><div className="sub"><h3>Remboursements</h3>
          {refundedAmount(entry) < paidAmount(entry) && <button type="button" className="soft" onClick={() => show(<PayForm key="r" entry={entry} refund />)}>Ajouter un remboursement</button>}</div>
          {(entry.refunds ?? []).map((p) => <button type="button" className="line" key={p.id} onClick={() => show(<PayForm key={p.id} entry={entry} payment={p} refund />)}>
            <span><b>{showDate(p.date)}</b><small>{doc.accounts.find((a) => a.id === p.accountId)?.name} · {p.method}</small></span><strong className="green">{format(p.amount, entry.currency)}</strong></button>)}
          <p>{entry.refunds?.length ? <>Coût réel après remboursement : <b>{format(paidAmount(entry) - refundedAmount(entry), entry.currency)}</b></> : 'Mutuelle, proche ou commerçant : la somme rendue réduit cette dépense, sans compter comme un revenu.'}</p></>}</div>}
      {entry && <History items={entry.history} currency={entry.currency} />}
    </Sheet>
  )
}

/** Paiement d'une fiche, ou somme rendue sur une dépense (`refund`). */
export function PayForm({ entry, payment, refund = false }: { entry: Entry; payment?: Payment; refund?: boolean }) {
  const { doc, today, close } = useApp()
  const { errors, busy, run } = useSubmit()
  const accounts = accountOptions(doc, payment?.accountId), income = entry.kind === 'revenu', left = refund ? paidAmount(entry) - refundedAmount(entry) + (payment?.amount ?? 0) : remaining(entry)
  const paidFrom = doc.accounts.find((a) => a.id === payment?.accountId)
  const init = payment?.accountId ?? (refund ? entry.payments[0]?.accountId : undefined) ?? doc.recurring.find((r) => r.id === entry.recurringId)?.accountId ?? accounts[0]?.[0] ?? ''
  const [f, setF] = useState({ amount: toInput(payment?.amount ?? left, entry.currency), date: payment?.date ?? today, accountId: init, method: payment?.method ?? 'Espèces',
    real: payment && paidFrom && paidFrom.currency !== entry.currency ? toInput(payment.accountAmount, paidFrom.currency) : '' })
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }))
  const acc = doc.accounts.find((a) => a.id === f.accountId), cross = !!acc && acc.currency !== entry.currency
  const others = (refund ? entry.refunds ?? [] : entry.payments).filter((p) => p.id !== payment?.id)
  const { id: _i, ...rest } = entry, keys = refund ? { paid: 'refund', accountId: 'refundAccountId', accountAmount: 'refundAccountAmount', payDate: 'refundDate' } : { paid: 'paid', accountId: 'accountId', accountAmount: 'accountAmount', payDate: 'payDate' }
  /** Une liste vide de remboursements n'est pas gardée : la fiche redevient exactement celle d'avant. */
  const withList = (l: Payment[]) => { if (!refund) return { ...rest, id: entry.id, payments: l }; const { refunds: _r, ...x } = rest; return { ...x, id: entry.id, ...(l.length ? { refunds: l } : {}) } }
  const submit = () => run((d, c) => {
    const e: Errors = {}
    const amount = read(f.amount, entry.currency, keys.paid, e), accountAmount = cross ? read(f.real, acc!.currency, keys.accountAmount, e) : amount
    if (!acc) e[keys.accountId] = 'Choisissez un compte.'
    guard(e)
    return save(d, 'entries', withList([...others, { id: payment?.id ?? crypto.randomUUID(), date: f.date, accountId: f.accountId, amount, accountAmount, method: f.method }]), c)
  }, refund ? 'Remboursement enregistré.' : 'Paiement enregistré.')
  return (
    <Sheet title={`${refund ? 'Remboursement' : income ? 'Encaisser' : 'Payer'} : ${entry.title}`} submit="Confirmer" onSubmit={submit} errors={errors} busy={busy}
      danger={payment && <button type="button" className="danger" onClick={async () => await ask(refund ? 'Retirer ce remboursement ? Le compte sera débité d’autant et la dépense reprendra son montant.' : income ? 'Annuler cet encaissement ? Le compte sera débité d’autant et la somme redeviendra attendue.' : 'Annuler ce paiement ? Le compte sera recrédité et la facture redeviendra due.', refund ? 'Retirer' : 'Annuler le paiement', true) && void run((d, c) => save(d, 'entries', withList(others), c), refund ? 'Remboursement retiré.' : 'Paiement annulé.', close)}>{refund ? 'Retirer ce remboursement' : 'Annuler ce paiement'}</button>}>
      <p>{refund ? <>Payé {format(paidAmount(entry), entry.currency)}, au plus {format(left, entry.currency)} à rembourser. La somme réduit les dépenses à la date où vous la recevez.</> : <>Montant total {format(entry.amount, entry.currency)}, reste {format(remaining(entry), entry.currency)}.</>}</p>
      <Amount label={refund ? 'Montant remboursé' : 'Montant'} name={keys.paid} currency={entry.currency} value={f.amount} set={set('amount')} errors={errors} />
      <Pick label={refund ? 'Compte crédité' : 'Compte'} name={keys.accountId} value={f.accountId} set={set('accountId')} errors={errors} options={accounts} empty={accounts.length ? undefined : 'Aucun compte'} />
      {cross && <Amount label="Montant réel sur le compte" name={keys.accountAmount} currency={acc!.currency} value={f.real} set={set('real')} errors={errors} />}
      <div className="two"><Text label={refund ? 'Reçu le' : 'Date'} name={keys.payDate} type="date" value={f.date} set={set('date')} errors={errors} />
        <Pick label="Moyen de paiement" name="method" value={f.method} set={set('method')} options={METHOD_OPTIONS} /></div>
    </Sheet>
  )
}

export function TransferForm({ transfer, fromId, toId }: { transfer?: Transfer; fromId?: string; toId?: string }) {
  const { doc, today } = useApp()
  const { errors, busy, run } = useSubmit()
  const accounts = accountOptions(doc)
  const cur = (id: string) => doc.accounts.find((a) => a.id === id)?.currency ?? 'XOF'
  const a0 = transfer?.fromId ?? fromId ?? accounts.find(([id]) => id !== toId)?.[0] ?? '', b0 = transfer?.toId ?? toId ?? accounts.find(([id]) => id !== a0)?.[0] ?? ''
  const [f, setF] = useState({ fromId: a0, toId: b0, date: transfer?.date ?? today, sent: transfer ? toInput(transfer.sent, cur(a0)) : '', fees: transfer?.fees ? toInput(transfer.fees, cur(a0)) : '',
    received: transfer ? toInput(transfer.received, cur(b0)) : '', rateDate: transfer?.rateDate ?? today, rateSource: transfer?.rateSource ?? '', note: transfer?.note ?? '' })
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }))
  const from = cur(f.fromId), to = cur(f.toId), exchange = from !== to
  const s = parseAmount(f.sent, from), r = parseAmount(f.received, to)
  const rate = exchange && s && r ? effectiveRate(from === 'XOF' ? s : r, from === 'CAD' ? s : r) : null
  const submit = () => run((d, c) => {
    const e: Errors = {}
    const sent = read(f.sent, from, 'sent', e), received = exchange ? read(f.received, to, 'received', e) : sent, fees = f.fees.trim() ? read(f.fees, from, 'fees', e) : 0
    if (exchange && !f.rateSource.trim()) e.rateSource = 'Indiquez qui a fait le change (banque, application, bureau).'
    guard(e)
    return save(d, 'transfers', { ...(transfer ? { id: transfer.id } : {}), fromId: f.fromId, toId: f.toId, date: f.date, sent, fees, received, ...(exchange ? { rateDate: f.rateDate } : {}), rateSource: exchange ? f.rateSource.trim() : '', note: f.note.trim() }, c)
  }, exchange ? 'Change enregistré.' : 'Virement enregistré.')
  if (accounts.length < 2 && !transfer) return <Sheet title="Virement" dirty={false}><p>Il faut au moins deux comptes. Créez-les dans l’onglet Comptes.</p></Sheet>
  return (
    <Sheet title={transfer ? 'Modifier le virement' : 'Virement ou change'} submit="Enregistrer" onSubmit={submit} errors={errors} busy={busy} danger={transfer && <DeleteButton name="transfers" id={transfer.id} />}>
      <p>Un virement déplace votre argent : ce n’est ni un revenu ni une dépense. Seuls les frais comptent en dépense.</p>
      <Pick label="Depuis" name="fromId" value={f.fromId} set={set('fromId')} errors={errors} options={accounts} />
      <Pick label="Vers" name="toId" value={f.toId} set={set('toId')} errors={errors} options={accounts} />
      <Amount label="Montant envoyé, hors frais" name="sent" currency={from} value={f.sent} set={set('sent')} errors={errors} />
      {exchange && <><Amount label="Montant réellement reçu" name="received" currency={to} value={f.received} set={set('received')} errors={errors} />
        {rate && <p className="note">Taux obtenu : 1 $ CA = {rate.replace('.', ',')} FCFA, hors frais.</p>}
        <div className="two"><Text label="Établissement ou source" name="rateSource" value={f.rateSource} set={set('rateSource')} errors={errors} />
          <Text label="Date du taux" name="rateDate" type="date" value={f.rateDate} set={set('rateDate')} /></div></>}
      <div className="two"><Amount label="Frais" name="fees" currency={from} value={f.fees} set={set('fees')} errors={errors} hint="Vide si aucun." />
        <Text label="Date" name="date" type="date" value={f.date} set={set('date')} errors={errors} /></div>
      <Text label="Note" name="note" value={f.note} set={set('note')} />
      {transfer && <History items={transfer.history} />}
    </Sheet>
  )
}

export function AccountForm({ account }: { account?: Account }) {
  const { doc, today } = useApp()
  const { errors, busy, run } = useSubmit()
  const [f, setF] = useState({ name: account?.name ?? '', type: account?.type ?? 'banque' as AccountType, currency: account?.currency ?? (doc.settings.country === 'CA' ? 'CAD' : 'XOF') as Currency,
    opening: account ? toInput(account.opening, account.currency) : '', openingDate: account?.openingDate ?? monthOf(today) + '-01', ownerId: account?.ownerId ?? 'mem-commun', archived: account?.archived ?? false })
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const submit = () => run((d, c) => {
    const e: Errors = {}, opening = f.opening.trim() ? read(f.opening, f.currency, 'opening', e) : 0
    guard(e)
    return save(d, 'accounts', { ...f, ...(account ? { id: account.id } : {}), name: f.name.trim(), opening }, c)
  }, 'Compte enregistré.')
  return (
    <Sheet title={account ? 'Modifier le compte' : 'Nouveau compte'} submit="Enregistrer" onSubmit={submit} errors={errors} busy={busy} danger={account && <DeleteButton name="accounts" id={account.id} />}>
      <Text label="Nom du compte" name="name" value={f.name} set={set('name')} errors={errors} hint="Évitez le numéro de compte complet." />
      <div className="two"><Pick label="Type" name="type" value={f.type} set={set('type')} errors={errors} options={Object.entries(ACCOUNT_TYPES)} />
        <Pick label="Devise" name="currency" value={f.currency} set={set('currency')} errors={errors} options={CUR} /></div>
      <Pick label="Titulaire" name="ownerId" value={f.ownerId} set={set('ownerId')} errors={errors} options={memberOptions(doc)} />
      <div className="two"><Amount label="Solde d’ouverture" name="opening" currency={f.currency} value={f.opening} set={set('opening')} errors={errors} />
        <Text label="À la date du" name="openingDate" type="date" value={f.openingDate} set={set('openingDate')} errors={errors} /></div>
      <p>Saisissez le solde tel qu’il était au début de cette journée. Ce n’est pas compté comme un revenu.</p>
      {account && <Check label="Compte archivé (masqué des saisies, historique conservé)" value={f.archived} set={set('archived')} />}
      {account && <History items={account.history} currency={account.currency} />}
    </Sheet>
  )
}

export function ReconcileForm({ account }: { account: Account }) {
  const { doc, today } = useApp()
  const { errors, busy, run } = useSubmit()
  const now = balance(doc, account, today)
  const [real, setReal] = useState(''), [reason, setReason] = useState('')
  const n = parseAmount(real, account.currency)
  return (
    <Sheet title={`Rapprocher : ${account.name}`} submit="Enregistrer l’écart" errors={errors} busy={busy} onSubmit={() => run((d, c) => {
      const e: Errors = {}, value = read(real, account.currency, 'real', e)
      guard(e)
      return save(d, 'adjustments', { accountId: account.id, date: today, amount: value - now, reason: reason.trim() }, c)
    }, 'Écart enregistré.')}>
      <p>Solde calculé : <b>{format(now, account.currency)}</b>. Cherchez d’abord une opération oubliée. L’écart restant sera tracé, sans compter comme revenu ni dépense.</p>
      <Amount label="Solde réel" name="real" currency={account.currency} value={real} set={setReal} errors={errors} />
      {n !== null && <p className="note">Écart : {format(n - now, account.currency)}</p>}
      <Text label="Motif" name="reason" value={reason} set={setReason} errors={errors} />
    </Sheet>
  )
}

export function RecurringForm({ item, kind = 'depense' }: { item?: Recurring; kind?: 'depense' | 'revenu' }) {
  const { doc, today } = useApp()
  const { errors, busy, run } = useSubmit()
  const k = item?.kind ?? kind, accounts = accountOptions(doc, item?.accountId)
  const [f, setF] = useState({ title: item?.title ?? '', amount: item ? toInput(item.amount, item.currency) : '', currency: item?.currency ?? doc.accounts[0]?.currency ?? 'XOF' as Currency,
    categoryId: item?.categoryId ?? (k === 'revenu' ? 'rev-1' : ''), memberId: item?.memberId ?? (k === 'revenu' ? 'mem-1' : 'mem-commun'), accountId: item?.accountId ?? accounts[0]?.[0] ?? '', method: item?.method ?? 'Virement',
    frequency: item?.frequency ?? 'mensuel' as Frequency, every: String(item?.every ?? 1), unit: item?.unit ?? 'mois' as 'jours' | 'mois', start: item?.start ?? today, end: item?.end ?? '',
    nature: item?.nature ?? 'fixe' as 'fixe' | 'variable', obligatory: item?.obligatory ?? k === 'depense', archived: item?.archived ?? false, auto: !!item?.auto, note: item?.note ?? '', from: monthOf(today) + '-01' })
  // Un nouveau tarif ne réécrit pas les échéances déjà passées : il s'applique à partir d'une date.
  const priced = !!item && f.currency === item.currency && f.start <= today && ![null, item.amount].includes(parseAmount(f.amount, f.currency))
  const set = (key: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [key]: v }))
  const submit = () => run((d, c) => {
    const e: Errors = {}, amount = read(f.amount, f.currency, 'amount', e)
    if (priced && !isDate(f.from)) e.from = 'Indiquez une date.'
    guard(e)
    const { end, from, auto, ...rest } = f, old = item && f.currency === item.currency ? changeAmount({ ...item, start: f.start }, amount, priced ? from : f.start) : { amount, ...(item?.former ? { former: [] } : {}) }
    return save(d, 'recurring', { ...rest, ...(item ? { id: item.id } : {}), kind: k, ...(item && amount === item.amount && f.currency === item.currency ? { amount, ...(item.former ? { former: item.former } : {}) } : old), every: Number(f.every), title: f.title.trim() || d.categories.find((x) => x.id === f.categoryId)?.name || '', skipped: item?.skipped ?? [], ...(auto && k === 'revenu' ? { auto: item?.auto ?? today } : {}), ...(end ? { end } : {}) }, c)
  }, 'Récurrence enregistrée.')
  return (
    <Sheet title={item ? 'Modifier la récurrence' : k === 'revenu' ? 'Revenu récurrent' : 'Charge récurrente'} submit="Enregistrer" onSubmit={submit} errors={errors} busy={busy} danger={item && <DeleteButton name="recurring" id={item.id} />}>
      <p>{k === 'revenu' ? 'Ce revenu reviendra à chaque échéance, jusqu’à ce que vous le changiez.' : 'Chaque échéance sera proposée. Rien n’est débité tant que vous ne confirmez pas.'}</p>
      <Pick label="Catégorie" name="categoryId" value={f.categoryId} set={(id) => { const c = doc.categories.find((x) => x.id === id); setF((x) => ({ ...x, categoryId: id, nature: c?.nature ?? x.nature, obligatory: c?.obligatory ?? x.obligatory })) }} errors={errors} empty="Choisir" options={categoryOptions(doc, k, item?.categoryId)} />
      <Text label="Intitulé (facultatif)" name="title" value={f.title} set={set('title')} errors={errors} />
      <div className="two"><Amount label="Montant prévu" name="amount" currency={f.currency} value={f.amount} set={set('amount')} errors={errors} />
        <Pick label="Devise" name="currency" value={f.currency} set={set('currency')} options={CUR} /></div>
      {priced && <Text label="Nouveau montant à partir du" name="from" type="date" value={f.from} set={set('from')} errors={errors} hint={`Les échéances plus anciennes gardent ${format(item!.amount, item!.currency)}.`} />}
      <Pick label="Fréquence" name="frequency" value={f.frequency} set={set('frequency')} options={Object.entries(FREQUENCIES)} />
      {f.frequency === 'perso' && <div className="two"><Text label="Tous les" name="every" type="number" value={f.every} set={set('every')} errors={errors} /><Pick label="Unité" name="unit" value={f.unit} set={set('unit')} options={[['jours', 'jours'], ['mois', 'mois']]} /></div>}
      <div className="two"><Text label="Première échéance" name="start" type="date" value={f.start} set={set('start')} errors={errors} /><Text label="Fin (facultative)" name="end" type="date" value={f.end} set={set('end')} errors={errors} /></div>
      <div className="two"><Pick label={k === 'revenu' ? 'Bénéficiaire' : 'Responsable'} name="memberId" value={f.memberId} set={set('memberId')} errors={errors} options={memberOptions(doc)} />
        <Pick label="Compte habituel" name="accountId" value={f.accountId} set={set('accountId')} errors={errors} empty="À préciser" options={accounts} /></div>
      {k === 'depense' && <><Choice legend="Type" name="nature" value={f.nature} set={set('nature')} options={[['fixe', 'Fixe'], ['variable', 'Variable']]} /><Check label="Dépense obligatoire" value={f.obligatory} set={set('obligatory')} /></>}
      {k === 'revenu' && <Check label="Compter comme reçu automatiquement à la date prévue" value={f.auto} set={set('auto')} />}
      {item && <Check label="Archivée (plus d’échéance proposée)" value={f.archived} set={set('archived')} />}
      {item && <History items={item.history} currency={item.currency} />}
    </Sheet>
  )
}

export function GoalForm({ goal, kind = 'projet' }: { goal?: Goal; kind?: Goal['kind'] }) {
  const { doc, today } = useApp()
  const { errors, busy, run } = useSubmit()
  const k = goal?.kind ?? kind
  const taken = new Set(live(doc.goals).filter((g) => g.id !== goal?.id).map((g) => g.accountId))
  const free = live(doc.accounts).filter((a) => !LIQUID.includes(a.type) && !taken.has(a.id))
  const linked = doc.accounts.find((a) => a.id === goal?.accountId)
  const [f, setF] = useState({ name: goal?.name ?? '', accountId: goal?.accountId ?? '', currency: linked?.currency ?? doc.settings.displayCurrency, target: goal && linked ? toInput(goal.target, linked.currency) : '',
    start: '', end: goal?.end ?? '', priority: goal?.priority ?? 'normale', note: goal?.note ?? '', archived: goal?.archived ?? false })
  const set = (key: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [key]: v }))
  const cur = doc.accounts.find((a) => a.id === f.accountId)?.currency ?? f.currency
  const submit = () => run((d, c) => {
    const e: Errors = {}, target = read(f.target, cur, 'target', e), start = !f.accountId && f.start.trim() ? read(f.start, cur, 'start', e) : 0
    if (!f.name.trim()) e.name = 'Donnez un nom.'
    guard(e)
    let accountId = f.accountId, next = d
    if (!accountId) {
      accountId = crypto.randomUUID()
      next = save(d, 'accounts', { id: accountId, name: f.name.trim(), type: k === 'projet' ? 'epargne' : 'placement', currency: cur, opening: start, openingDate: monthOf(today) + '-01', ownerId: 'mem-commun', archived: false }, c)
    }
    return save(next, 'goals', { ...(goal ? { id: goal.id } : {}), name: f.name.trim(), kind: k, accountId, target, ...(f.end ? { end: f.end } : {}), priority: f.priority, note: f.note.trim(), archived: f.archived }, c)
  }, 'Objectif enregistré.')
  return (
    <Sheet title={goal ? 'Modifier l’objectif' : k === 'projet' ? 'Nouveau projet d’épargne' : 'Nouveau placement'} submit="Enregistrer" onSubmit={submit} errors={errors} busy={busy} danger={goal && <DeleteButton name="goals" id={goal.id} />}>
      <Text label="Nom" name="name" value={f.name} set={set('name')} errors={errors} />
      <Pick label="Argent conservé sur" name="accountId" value={f.accountId} set={set('accountId')} errors={errors} empty={goal ? undefined : 'Nouveau compte dédié'} options={free.map((a): [string, string] => [a.id, `${a.name} · ${LABEL[a.currency]}`])} />
      {!f.accountId && <div className="two"><Pick label="Devise" name="currency" value={f.currency} set={set('currency')} options={CUR} /><Amount label="Déjà mis de côté" name="start" currency={cur} value={f.start} set={set('start')} errors={errors} /></div>}
      <div className="two"><Amount label="Objectif" name="target" currency={cur} value={f.target} set={set('target')} errors={errors} /><Text label="Échéance (facultative)" name="end" type="month" value={f.end} set={set('end')} errors={errors} /></div>
      <Pick label="Priorité" name="priority" value={f.priority} set={set('priority')} options={[['haute', 'Haute'], ['normale', 'Normale'], ['basse', 'Basse']]} />
      <Text label="Note" name="note" value={f.note} set={set('note')} max={300} />
    </Sheet>
  )
}

export function BudgetForm({ month, currency }: { month: Month; currency: Currency }) {
  const { doc } = useApp()
  const { errors, setErrors, busy, run } = useSubmit()
  const budget = findBudget(doc, month, currency)
  /** Premier budget en FCFA : la Santé y figure d'office, modifiable avant d'accepter. */
  const withStart = (p: ReturnType<typeof proposeBudget>) => (currency === 'XOF' && !doc.settings.healthStart && lacksHealth(doc, p.lines) ? { ...p, lines: [...p.lines, { categoryId: HEALTH, amount: HEALTH_START }] } : p)
  const seed = (carry: boolean) => {
    const p = budget ? { income: budget.income.revised, lines: budget.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised })) } : withStart(proposeBudget(doc, month, currency, carry))
    return { income: toInput(p.income, currency), lines: p.lines.map((l) => ({ id: l.categoryId, text: toInput(l.amount, currency) })) }
  }
  const [spread, setSpread] = useState(true), later = budget ? laterBudgets(doc, budget) : []
  const [carry, setCarry] = useState(false), [f, setF] = useState(() => seed(false))
  const name = (id: string) => doc.categories.find((c) => c.id === id)?.name ?? ''
  const total = sum(f.lines.map((l) => parseAmount(l.text, currency) ?? 0)), income = parseAmount(f.income, currency) ?? 0
  const submit = () => run((d, c) => {
    const e: Errors = {}
    const inc = f.income.trim() ? read(f.income, currency, 'income', e) : 0
    const lines = f.lines.map((l) => ({ categoryId: l.id, amount: l.text.trim() ? read(l.text, currency, l.id, e) : 0 }))
    guard(e)
    const kept = save(d, 'budgets', reviseBudget(findBudget(d, month, currency), month, currency, inc, lines), c), saved = currency === 'XOF' ? setSettings(kept, { healthStart: true }) : kept
    return budget && spread ? carryForward(saved, findBudget(saved, month, currency)!, { income: budget.income.revised, lines: budget.lines.map((l) => ({ categoryId: l.categoryId, amount: l.revised })) }, c) : saved
  }, budget && spread && later.length ? 'Budget enregistré, mois suivants compris.' : 'Budget enregistré. Les prochains mois partiront de ces montants.')
  return (
    <Sheet title={`Budget de ${showMonth(month).toLowerCase()} en ${LABEL[currency]}`} submit={budget ? 'Réviser' : 'Accepter ce budget'} onSubmit={submit} errors={errors} busy={busy} danger={budget && <DeleteButton name="budgets" id={budget.id} />}>
      {budget ? <p>Le budget initial reste conservé. Les mois à venir partiront des montants que vous enregistrez ici.</p>
        : <p>Proposition tirée du dernier budget et de vos charges récurrentes. Modifiez, retirez ou ajoutez des postes avant d’accepter.</p>}
      {!budget && <Check label="Reporter les restes positifs du mois précédent" value={carry} set={(v) => { setCarry(v); setF(seed(v)) }} />}
      <Amount label="Revenus prévus" name="income" currency={currency} value={f.income} set={(v) => setF((x) => ({ ...x, income: v }))} errors={errors} />
      {f.lines.map((l) => <div className="planrow" key={l.id}>
        <Amount label={name(l.id)} name={l.id} currency={currency} value={l.text} set={(v) => setF((x) => ({ ...x, lines: x.lines.map((y) => (y.id === l.id ? { ...y, text: v } : y)) }))} errors={errors} />
        <button type="button" className="soft" aria-label={'Retirer ' + name(l.id)} onClick={() => { setErrors({}); setF((x) => ({ ...x, lines: x.lines.filter((y) => y.id !== l.id) })) }}>Retirer</button></div>)}
      <Pick label="Ajouter un poste" name="add" value="" set={(id) => id && !f.lines.some((l) => l.id === id) && setF((x) => ({ ...x, lines: [...x.lines, { id, text: '' }] }))} empty="Choisir une catégorie" options={categoryOptions(doc, 'depense')} />
      {later.length > 0 && <Check label={`Appliquer aussi ces changements aux mois suivants déjà préparés (${later.map((b) => showMonth(b.month).toLowerCase()).join(', ')})`} value={spread} set={setSpread} />}
      <p className="note">Total des enveloppes : <b>{format(total, currency)}</b>. Reste à répartir : <b className={income < total ? 'error' : ''}>{format(income - total, currency)}</b></p>
    </Sheet>
  )
}

export function CategoryForm({ category }: { category?: Category }) {
  const { doc } = useApp()
  const { errors, busy, run } = useSubmit()
  const [f, setF] = useState({ name: category?.name ?? '', kind: category?.kind ?? 'depense', parentId: category?.parentId ?? '', nature: category?.nature ?? 'variable', obligatory: category?.obligatory ?? false, archived: category?.archived ?? false, icon: iconName(category) })
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }))
  const parents = live(doc.categories).filter((c) => c.kind === f.kind && !c.parentId && c.id !== category?.id).map((c): [string, string] => [c.id, c.name])
  return (
    <Sheet title={category ? 'Modifier la catégorie' : 'Nouvelle catégorie'} submit="Enregistrer" errors={errors} busy={busy} danger={category && <DeleteButton name="categories" id={category.id} />}
      onSubmit={() => run((d, c) => { const { parentId, ...r } = f; return save(d, 'categories', { ...r, ...(category ? { id: category.id } : {}), name: f.name.trim(), ...(parentId ? { parentId } : {}) }, c) }, 'Catégorie enregistrée.')}>
      {!category && <Choice legend="Pour" name="kind" value={f.kind} set={(v) => { set('kind')(v); set('parentId')('') }} options={[['depense', 'Dépenses'], ['revenu', 'Revenus']]} />}
      <Text label="Nom" name="name" value={f.name} set={set('name')} errors={errors} />
      <fieldset><legend>Icône</legend><div className="iconpick">{Object.entries(ICONS).map(([k, Icon]) => <button type="button" key={k} aria-label={'Icône ' + k} aria-pressed={f.icon === k} onClick={() => set('icon')(k)}><Icon /></button>)}</div></fieldset>
      <Pick label="Sous-catégorie de" name="parentId" value={f.parentId} set={set('parentId')} errors={errors} empty="Aucune (catégorie principale)" options={parents} />
      {f.kind === 'depense' && <><Choice legend="Type proposé" name="nature" value={f.nature} set={set('nature')} options={[['fixe', 'Fixe'], ['variable', 'Variable']]} /><Check label="Obligatoire par défaut" value={f.obligatory} set={set('obligatory')} /></>}
      {category && <Check label="Désactivée (masquée des saisies, historique conservé)" value={f.archived} set={set('archived')} />}
    </Sheet>
  )
}

/** Ouvre la page CAD vers XOF d'un site de référence. `pick` retient ce site comme source du taux saisi. */
export const RateSites = ({ pick, chosen }: { pick?: (name: string) => void; chosen?: string }) => <div className="ratesites" role="group" aria-label="Sites de référence">
  {RATE_SOURCES.map((s) => <a key={s.name} className={'soft' + (chosen === s.name ? ' on' : '')} href={s.url} target="_blank" rel="noopener noreferrer" onClick={() => pick?.(s.name)}>{s.name}<span aria-hidden> ↗</span><span className="sr"> : ouvrir le taux dans un nouvel onglet</span></a>)}</div>

export function RateForm({ rate }: { rate?: Rate }) {
  const { today } = useApp()
  const { errors, busy, run } = useSubmit()
  const [f, setF] = useState({ x: rate?.xofPerCad.replace('.', ',') ?? '', date: rate?.date ?? today, source: rate?.source ?? '' })
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }))
  return (
    <Sheet title={rate ? 'Modifier le taux' : 'Saisir un taux'} submit="Enregistrer" errors={errors} busy={busy} danger={rate && <DeleteButton name="rates" id={rate.id} />}
      onSubmit={() => run((d, c) => { const r = readRate(f.x), x = 'rate' in r ? r.rate : null; guard(x ? {} : { xofPerCad: 'error' in r && r.error === 'inverse' ? 'Ce taux est dans l’autre sens (1 FCFA en dollars). Relevez la valeur de 1 dollar canadien en FCFA.' : 'Indiquez la valeur de 1 dollar canadien en FCFA, telle qu’affichée sur le site.' }); return save(d, 'rates', { ...(rate ? { id: rate.id } : {}), date: f.date, xofPerCad: x!, source: f.source.trim() }, c) }, 'Taux enregistré.')}>
      {(!rate || rate.date === today) && <div className="field"><p>Ouvrez un site, relevez le taux, puis revenez le saisir ici. Sa source est remplie pour vous.</p>
        <RateSites chosen={f.source} pick={(name) => setF((o) => ({ ...o, source: name, date: today }))} /></div>}
      <Field label="1 dollar canadien = … FCFA" name="xofPerCad" errors={errors}>{(p) => <input {...p} type="text" inputMode="decimal" value={f.x} onChange={(e) => set('x')(e.target.value)} />}</Field>
      <Text label="Date du taux" name="date" type="date" value={f.date} set={set('date')} errors={errors} />
      <Text label="Source" name="source" value={f.source} set={set('source')} errors={errors} />
      <p>Ce taux sert à afficher des totaux et des estimations. Il ne modifie aucune opération. XE et Wise affichent un taux moyen du marché : votre banque appliquera le sien.</p>
    </Sheet>
  )
}

export function AddMenu() {
  const { show } = useApp()
  const items: [string, string, LucideIcon, string, () => void][] = [
    ['Dépense payée', 'Marché, carburant, pharmacie…', BanknoteArrowUp, 'out', () => show(<EntryForm key="d" kind="depense" />)],
    ['Revenu', 'Salaire, prime, activité…', BanknoteArrowDown, 'in', () => show(<EntryForm key="r" kind="revenu" />)],
    ['Facture à payer', 'Sans débit immédiat', ReceiptText, '', () => show(<EntryForm key="f" kind="depense" preset={{ mode: 'impayee' }} />)],
    ['Virement, épargne ou change', 'Entre vos comptes', ArrowLeftRight, '', () => show(<TransferForm key="t" />)],
    ['Charge récurrente', 'Proposée à chaque échéance', CalendarClock, '', () => show(<RecurringForm key="c" />)],
    ['Projet d’épargne', 'Objectif et échéance', Target, '', () => show(<GoalForm key="g" />)],
  ]
  return <Sheet title="Ajouter" dirty={false}><div className="menu grid2">{items.map(([t, s, Icon, tone, go]) => <button type="button" key={t} onClick={go}><i className={tone} aria-hidden><Icon /></i><b>{t}</b><small>{s}</small></button>)}</div></Sheet>
}
