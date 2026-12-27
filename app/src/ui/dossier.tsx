/** Question ouverte : un résumé anonyme que l'utilisateur relit, copie et soumet lui-même à l'IA de son choix. */
import { useMemo, useState } from 'react'
import { Copy, Share2 } from 'lucide-react'
import { dossier } from '../domain/dossier'
import { Check, Sheet } from './kit'
import { useApp } from './state'

export function DossierForm({ question: first }: { question: string }) {
  const { doc, today, toast } = useApp(), [question, setQuestion] = useState(first), [rounded, setRounded] = useState(true), [asked, setAsked] = useState(false), [error, setError] = useState('')
  const text = useMemo(() => dossier(doc, today, question, rounded, asked), [doc, today, question, rounded, asked])
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast('Dossier copié. Collez-le dans l’IA de votre choix.') } catch { setError('La copie automatique est refusée ici. Sélectionnez le texte ci-dessous, puis copiez-le.') } }
  return <Sheet title="Question complexe" dirty={false}>
    <p>Certaines questions demandent un raisonnement général, hors de portée des calculs de l’application. Ce dossier résume votre budget sans noms, comptes, intitulés ni notes. Les montants et les catégories restent toutefois ceux de votre foyer. L’application ne l’envoie à personne : relisez-le, copiez-le, puis collez-le dans l’IA de votre choix.</p>
    <label className="field">Votre question, pour vous seulement tant que la case ci-dessous n’est pas cochée<textarea rows={3} maxLength={600} value={question} placeholder="Ex. Vaut-il mieux rembourser un prêt ou constituer d’abord une réserve avant de partir au Canada ?" onChange={(e) => setQuestion(e.target.value)} /></label>
    <Check label="Ajouter ma question telle que je l’ai écrite" value={asked} set={setAsked} />
    {asked && <p className="ratenote">Votre phrase sera copiée mot pour mot. Retirez-en les noms, numéros et adresses.</p>}
    <Check label="Arrondir les montants" value={rounded} set={setRounded} />
    <label className="field">Texte exact qui sera copié<textarea className="dkdossier" rows={12} readOnly value={text} onFocus={(e) => e.target.select()} /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <span className="actions"><button type="button" className="cta" disabled={asked && !question.trim()} onClick={() => void copy()}><Copy />Copier le dossier</button>
      {typeof navigator.share === 'function' && <button type="button" className="soft" disabled={asked && !question.trim()} onClick={() => void navigator.share({ text }).catch(() => {})}><Share2 />Partager</button>}</span>
    <p><small>Une fois collé, ce texte est traité selon les règles du service choisi. Vérifiez ses réponses avant toute décision financière importante.</small></p>
  </Sheet>
}
