/** Question ouverte : un résumé anonyme que l'utilisateur relit, copie et soumet lui-même à l'IA de son choix. */
import { useMemo, useState } from 'react'
import { Copy, Share2 } from 'lucide-react'
import { dossier } from '../domain/dossier'
import { Check, Sheet } from './kit'
import { Veil } from './secret'
import { useApp } from './state'

export function DossierForm({ question: first }: { question: string }) {
  const { doc, today, toast } = useApp(), [question, setQuestion] = useState(first), [rounded, setRounded] = useState(true), [asked, setAsked] = useState(false), [error, setError] = useState('')
  const text = useMemo(() => dossier(doc, today, question, rounded, asked), [doc, today, question, rounded, asked])
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast('Dossier copié. Collez-le où vous voulez poser la question.') } catch { setError('La copie automatique est refusée ici. Sélectionnez le texte ci-dessous, puis copiez-le.') } }
  return <Sheet title="Question complexe" dirty={false}>
    <p>Résumé sans noms ni comptes, à copier et à transmettre à la personne ou à l’outil de votre choix. Les montants sont ceux de votre foyer.</p>
    <label className="field">Votre question<textarea rows={3} maxLength={600} value={question} placeholder="Ex. Vaut-il mieux rembourser un prêt ou constituer d’abord une réserve avant de partir au Canada ?" onChange={(e) => setQuestion(e.target.value)} /></label>
    <Check label="Ajouter ma question telle que je l’ai écrite" value={asked} set={setAsked} />
    {asked && <p className="ratenote">Retirez-en les noms, numéros et adresses.</p>}
    <Check label="Arrondir les montants" value={rounded} set={setRounded} />
    <Veil><label className="field">Texte exact qui sera copié<textarea className="dkdossier" rows={12} readOnly value={text} onFocus={(e) => e.target.select()} /></label></Veil>
    {error && <p role="alert" className="error">{error}</p>}
    <span className="actions"><button type="button" className="cta" disabled={asked && !question.trim()} onClick={() => void copy()}><Copy />Copier le dossier</button>
      {typeof navigator.share === 'function' && <button type="button" className="soft" disabled={asked && !question.trim()} onClick={() => void navigator.share({ text }).catch(() => {})}><Share2 />Partager</button>}</span>
  </Sheet>
}
