/** Coût de la vie : le budget du foyer face aux repères publiés pour la Côte d'Ivoire ou le Canada. */
import { Secret } from './secret'
import { useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { format, type Currency } from '../domain/money'
import { showDate, showMonth } from '../domain/dates'
import { isStale } from '../domain/engine'
import { CANADA_TOTAL, CHECKED, elsewhere, GROUPS, HOUSING_LIMIT, living, outdated, PARITY, PRICES, SOURCES, type Country, type Source } from '../domain/living'
import { Empty, Section } from './parts'
import { useApp } from './state'

const NAME: Record<Country, string> = { CI: 'Côte d’Ivoire', CA: 'Canada' }
const pct = (n: number) => `${n < 0 ? '−' : ''}${String(Math.abs(n) / 10).replace('.', ',')} %`
/** Ordre de grandeur : dix dollars ou mille francs près. */
const about = (n: number, c: Currency) => format(Math.round(n / 1000) * 1000, c).replace(',00', '').replace(/ /g, '\u00a0')
const Cite = ({ s }: { s: Source }) => <small className="cite"><a href={s.url} target="_blank" rel="noopener noreferrer">{s.name}<ExternalLink aria-hidden /></a>, {s.period}.</small>

export function LivingCost() {
  const { doc, today, go } = useApp(), [country, setCountry] = useState<Country>(doc.settings.country)
  const v = useMemo(() => living(doc, country, today), [doc, country, today]), other: Country = doc.settings.displayCurrency === 'XOF' ? 'CA' : 'CI'
  const pick = <div className="switcher" role="group" aria-label="Pays de référence">{(['CI', 'CA'] as Country[]).map((c) => <button key={c} aria-pressed={country === c} onClick={() => setCountry(c)}>{NAME[c]}</button>)}</div>
  if (!v) return <>{pick}<Empty>Notez quelques dépenses : elles seront comparées ici aux repères {country === 'CI' ? 'de la Côte d’Ivoire' : 'du Canada'}.</Empty></>
  const f = (n: number) => format(n, v.currency), top = Math.max(...v.rows.map((r) => Math.max(r.share, r.ref ?? 0)), 1), e = elsewhere(doc, v.spent, v.currency, today)
  const food = v.rows.find((r) => r.group === 'alimentation')!, price = PRICES[country]
  return <div className="living">{pick}
    <p>{v.months.length > 1 || v.months[0] !== today.slice(0, 7) ? `Moyenne mensuelle de ${v.months.map((m) => showMonth(m).toLowerCase()).reverse().join(', ')}` : 'Mois en cours, incomplet'} : <b>{f(v.spent)}</b> de dépenses pour <Secret>{f(v.income)}</Secret> de revenus.{v.missing && ' Les montants sans taux de change n’y sont pas.'}</p>
    {outdated(today) && <p className="note">Ces repères ont été relevés le {showDate(CHECKED)}. Ils ont plus d’un an : consultez les sources pour des valeurs récentes.</p>}
    <div className="cols">
      <Section title="Votre budget par poste">
        <div className="shares">{v.rows.filter((r) => r.amount > 0 || r.ref).map((r) => <div key={r.group}><span>{GROUPS[r.group]}</span><b>{pct(r.share)}</b><i aria-hidden><i style={{ width: `${(r.share * 100) / top}%` }} />{r.ref !== null && <u style={{ left: `${(r.ref * 100) / top}%` }} />}</i><small>{f(r.amount)} par mois{r.ref !== null && ` · repère ${pct(r.ref)}`}</small></div>)}</div>
        <div className="legend"><span><i className="key out" />Votre foyer</span><span><i className="key mark" />Repère {NAME[country]}</span></div>
        <Cite s={country === 'CA' ? SOURCES.ecm : SOURCES.ehcvm} /></Section>
      <Section title="Effet de la hausse des prix"><p>Environ <b>{f(v.dearer)}</b> de plus par mois dans un an, au rythme des douze derniers mois publiés.</p>
        <table><thead><tr><th>Poste</th><th>Hausse sur un an</th><th>Pour vous, par mois</th></tr></thead><tbody>{v.rows.filter((r) => r.amount > 0).map((r) => <tr key={r.group}><td>{GROUPS[r.group]}</td><td>{r.rise === null ? `${pct(price.all)} (ensemble)` : pct(r.rise)}</td><td>{f(Math.round((r.amount * (r.rise ?? price.all)) / 1000))}</td></tr>)}</tbody></table>
        <Cite s={country === 'CA' ? SOURCES.ipc : SOURCES.ihpc} /></Section>
      <Section title={country === 'CA' ? 'Logement abordable' : 'Poids de l’alimentation'}>{country === 'CA' ? <>{v.housing ? <p>Logement, eau et énergie absorbent <b><Secret>{pct(v.housing.share)}</Secret></b> de vos revenus. {v.housing.ok ? `C’est sous le seuil canadien de ${HOUSING_LIMIT} %.` : `C’est au-dessus du seuil canadien de ${HOUSING_LIMIT} %, au-delà duquel un logement n’est plus considéré comme abordable.`}</p> : <p>Aucun revenu enregistré : la part du logement ne peut pas être calculée.</p>}
          <p>Seuil calculé sur le revenu avant impôt.</p><Cite s={SOURCES.schl} /></>
        : <><p>L’alimentation représente <b>{pct(food.share)}</b> de vos dépenses, contre 46,3 % chez les ménages ivoiriens non pauvres.</p><Cite s={SOURCES.ehcvm} /></>}</Section>
      <Section title={`Le même niveau de vie ${other === 'CA' ? 'au Canada' : 'en Côte d’Ivoire'}`}><>
        <div className="pairs"><div><small>Pour un niveau d’achat comparable</small><b>≈ {about(e.same, e.to)}</b><small>par mois</small></div><div><small>Simple conversion</small><b>{e.exchanged === null ? 'Aucun taux' : `≈ ${about(e.exchanged, e.to)}`}</b><small>{e.rate ? `taux du ${showDate(e.rate.date)}${isStale(e.rate, today, doc.settings.staleDays) ? ', périmé' : ''}` : 'à saisir dans Devises'}</small></div></div>
        {e.exchanged === null && <button className="soft" onClick={() => go('devises')}>Saisir un taux</button>}
        <p>Moyenne nationale : 1 $ CA achète autant que {PARITY.replace('.', ',')} FCFA en Côte d’Ivoire.</p>
        {other === 'CA' && <p>Repère : un ménage canadien a dépensé en moyenne {about(CANADA_TOTAL * 100, 'CAD')} en 2023, soit {about((CANADA_TOTAL * 100) / 12, 'CAD')} par mois.</p>}<Cite s={SOURCES.ppa} />{other === 'CA' && <Cite s={SOURCES.ecm} />}</></Section>
    </div></div>
}
