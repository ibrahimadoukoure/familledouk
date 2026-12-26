/** Champ de montant : les milliers se séparent pendant la frappe, sans déplacer le curseur. */
import { useLayoutEffect, useRef, type InputHTMLAttributes } from 'react'
import { groupTyped, type Currency } from '../domain/money'

const bare = (s: string) => s.replace(/[\s\u00a0\u202f]/g, '')
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { currency: Currency; value: string; set: (v: string) => void }
export function AmountInput({ currency, value, set, ...rest }: Props) {
  const ref = useRef<HTMLInputElement>(null), caret = useRef<number | null>(null), shown = groupTyped(value, currency)
  useLayoutEffect(() => {
    const el = ref.current, n = caret.current
    caret.current = null
    if (n === null || !el || document.activeElement !== el) return
    let i = 0
    for (let left = n; i < shown.length && left > 0; i++) if (bare(shown[i]!)) left--
    el.setSelectionRange(i, i)
  })
  return <input {...rest} ref={ref} type="text" inputMode={currency === 'CAD' ? 'decimal' : 'numeric'} maxLength={20} autoComplete="off" value={shown} onChange={(e) => {
    const el = e.target
    let text = bare(el.value), before = bare(el.value.slice(0, el.selectionStart ?? el.value.length)).length
    // Effacer un espace de séparation efface le chiffre qui le précède, sinon la touche semblerait sans effet.
    if (text === bare(shown) && (e.nativeEvent as InputEvent).inputType === 'deleteContentBackward' && before > 0) { text = text.slice(0, before - 1) + text.slice(before); before-- }
    caret.current = before
    set(groupTyped(text === bare(el.value) ? el.value : text, currency))
  }} />
}
