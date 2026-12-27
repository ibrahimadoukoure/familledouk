/** Coût de la vie : le budget du foyer face aux repères publiés pour la Côte d'Ivoire ou le Canada. */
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
  const food = v.rows.find((r) => r.group === 'alimentation')!, price = PRICES[country], fastest = v.rows.filter((r) => r.amount > 0 && r.rise !== null).sort((a, b) => b.amount * b.rise! - a.amount * a.rise!)[0]
  return <div className="living">{pick}
    <p>{v.months.length > 1 || v.months[0] !== today.slice(0, 7) ? `Moyenne mensuelle de ${v.months.map((m) => showMonth(m).toLowerCase()).reverse().join(', ')}` : 'Mois en cours, incomplet'} : <b>{f(v.spent)}</b> de dépenses pour {f(v.income)} de revenus.{v.missing && ' Les montants sans taux de change n’y sont pas.'}</p>
    {outdated(today) && <p className="note">Ces repères ont été relevés le {showDate(CHECKED)}. Ils ont plus d’un an : consultez les sources pour des valeurs récentes.</p>}
    <div className="cols">
      <Section title="Votre budget par poste"><p>{country === 'CA' ? 'Part de chaque poste, comparée à celle d’un ménage canadien moyen.' : 'Part de chaque poste. Pour la Côte d’Ivoire, seul un repère national sur l’alimentation a pu être vérifié.'}</p>
        <div className="shares">{v.rows.filter((r) => r.amount > 0 || r.ref).map((r) => <div key={r.group}><span>{GROUPS[r.group]}</span><b>{pct(r.share)}</b><i aria-hidden><i style={{ width: `${(r.share * 100) / top}%` }} />{r.ref !== null && <u style={{ left: `${(r.ref * 100) / top}%` }} />}</i><small>{f(r.amount)} par mois{r.ref !== null && ` · repère ${pct(r.ref)}`}</small></div>)}</div>
        <div className="legend"><span><i className="key out" />Votre foyer</span><span><i className="key mark" />Repère {NAME[country]}</span></div>
        <Cite s={country === 'CA' ? SOURCES.ecm : SOURCES.ehcvm} /></Section>
      <Section title="Effet de la hausse des prix"><p>Les mêmes achats coûteraient environ <b>{f(v.dearer)}</b> de plus par mois dans un an, si les prix continuaient d’augmenter comme sur les douze derniers mois publiés.</p>
        <table><thead><tr><th>Poste</th><th>Hausse sur un an</th><th>Pour vous, par mois</th></tr></thead><tbody>{v.rows.filter((r) => r.amount > 0).map((r) => <tr key={r.group}><td>{GROUPS[r.group]}</td><td>{r.rise === null ? `${pct(price.all)} (ensemble)` : pct(r.rise)}</td><td>{f(Math.round((r.amount * (r.rise ?? price.all)) / 1000))}</td></tr>)}</tbody></table>
        {fastest && fastest.rise! > 0 && <p>Le poste qui pèse le plus dans cette hausse est « {GROUPS[fastest.group]} ».</p>}<Cite s={country === 'CA' ? SOURCES.ipc : SOURCES.ihpc} /></Section>
      <Section title={country === 'CA' ? 'Logement abordable' : 'Poids de l’alimentation'}>{country === 'CA' ? <>{v.housing ? <p>Logement, eau et énergie absorbent <b>{pct(v.housing.share)}</b> de vos revenus. {v.housing.ok ? `C’est sous le seuil canadien de ${HOUSING_LIMIT} %.` : `C’est au-dessus du seuil canadien de ${HOUSING_LIMIT} %, au-delà duquel un logement n’est plus considéré comme abordable.`}</p> : <p>Aucun revenu enregistré : la part du logement ne peut pas être calculée.</p>}
          <p>Le seuil canadien porte sur le revenu avant impôt. Si vous notez des revenus nets, votre part réelle est un peu plus basse.</p><Cite s={SOURCES.schl} /></>
        : <><p>L’alimentation représente <b>{pct(food.share)}</b> de vos dépenses, contre 46,3 % chez les ménages ivoiriens non pauvres. {food.share < 463 ? 'Une part plus faible laisse davantage de place aux autres postes et à l’épargne.' : 'Une part plus forte rend votre budget plus sensible au prix des produits alimentaires.'}</p><Cite s={SOURCES.ehcvm} /></>}</Section>
      <Section title={`Le même niveau de vie ${other === 'CA' ? 'au Canada' : 'en Côte d’Ivoire'}`}><>
        <div className="pairs"><div><small>Pour un niveau d’achat comparable</small><b>≈ {about(e.same, e.to)}</b><small>par mois</small></div><div><small>Simple conversion</small><b>{e.exchanged === null ? 'Aucun taux' : `≈ ${about(e.exchanged, e.to)}`}</b><small>{e.rate ? `taux du ${showDate(e.rate.date)}${isStale(e.rate, today, doc.settings.staleDays) ? ', périmé' : ''}` : 'à saisir dans Devises'}</small></div></div>
        <p>{e.exchanged === null ? <button className="soft" onClick={() => go('devises')}>Saisir un taux</button> : other === 'CA' ? 'Convertir votre budget au taux de change sous-estime ce qu’il faudrait réellement au Canada, où les prix sont plus élevés.' : 'En Côte d’Ivoire, où les prix sont plus bas, le même niveau de vie demande moins que la conversion au taux de change.'}</p>
        <p>Calcul : 1 $ CA au Canada achète autant que {PARITY.replace('.', ',')} FCFA en Côte d’Ivoire, en moyenne nationale. Le loyer, la garde d’enfants ou la ville choisie peuvent changer fortement ce montant.</p>
        {other === 'CA' && <p>Repère : un ménage canadien a dépensé en moyenne {about(CANADA_TOTAL * 100, 'CAD')} en 2023, soit {about((CANADA_TOTAL * 100) / 12, 'CAD')} par mois.</p>}<Cite s={SOURCES.ppa} />{other === 'CA' && <Cite s={SOURCES.ecm} />}</></Section>
    </div></div>
}
