/** Montants cachés dans un texte déjà rédigé. Confidentialité à l'écran seulement : les données ne changent pas. */
export const DOTS = '••••••'
const AMOUNT = /[−-]?\d[\d\s\u00a0\u202f]*(?:,\d+)?[\s\u00a0\u202f]*(?:FCFA|\$[\s\u00a0\u202f]?CA)/g
/** Ce qui permettrait de retrouver un salaire ou l'épargne. Les dépenses et le budget n'en font pas partie. */
const PRIVATE = /salaire|revenu|entr[ée]e|[ée]pargne|marge|solde|r[ée]serve|mis de c[ôo]t[ée]|resterait|manque|il faudrait|sur un an/i
export const hideAmounts = (text: string): string => text.replace(AMOUNT, DOTS)
export const isPrivate = (text: string): boolean => PRIVATE.test(text)
/** Une réponse dont le titre parle de revenus ou d'épargne est cachée en entier ; sinon, seules ses lignes sensibles le sont. */
export function maskReply(head: string, items: string[]): { head: string; items: string[] } {
  const whole = isPrivate(head)
  return { head: whole ? hideAmounts(head) : head, items: items.map((x) => (whole || isPrivate(x) ? hideAmounts(x) : x)) }
}
