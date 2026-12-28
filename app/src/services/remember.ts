/** Choix d'affichage gardés sur l'appareil : le dernier compte utilisé, la période d'un graphique. Jamais un montant. */
export type Kept = 'compte' | 'graphique' | 'periode' | 'recus' | 'theme'
const key = (k: Kept) => 'douk-choix-' + k
export const recall = (k: Kept): string => { try { return localStorage.getItem(key(k)) ?? '' } catch { return '' } }
export const remember = (k: Kept, v: string) => { try { localStorage.setItem(key(k), v) } catch { /* stockage refusé : le choix vaut pour cette séance */ } }
/** Efface de l'appareil les choix d'affichage et le nom qui lui avait été donné. Le budget n'est pas concerné. */
export const forget = () => { try { for (const k of ['compte', 'graphique', 'periode', 'recus', 'theme'] as const) localStorage.removeItem(key(k)); localStorage.removeItem('douk-etapes-masquees'); localStorage.removeItem('dk3-label') } catch { /* rien n'était gardé */ } }
/** Demande au navigateur de ne pas effacer le budget quand la place manque. */
export const holdStorage = () => { void navigator.storage?.persist?.().catch(() => false) }
export const isHeld = async (): Promise<boolean | null> => (await navigator.storage?.persisted?.().catch(() => null)) ?? null
