/** Choix d'affichage gardés sur l'appareil : le dernier compte utilisé, la période d'un graphique. Jamais un montant. */
export type Kept = 'compte' | 'graphique' | 'periode'
const key = (k: Kept) => 'douk-choix-' + k
export const recall = (k: Kept): string => { try { return localStorage.getItem(key(k)) ?? '' } catch { return '' } }
export const remember = (k: Kept, v: string) => { try { localStorage.setItem(key(k), v) } catch { /* stockage refusé : le choix vaut pour cette séance */ } }
/** Demande au navigateur de ne pas effacer le budget quand la place manque. */
export const holdStorage = () => { void navigator.storage?.persist?.().catch(() => false) }
export const isHeld = async (): Promise<boolean | null> => (await navigator.storage?.persisted?.().catch(() => null)) ?? null
