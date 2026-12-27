/**
 * Dictée par le navigateur. Selon l'appareil, la voix est transcrite sur place ou par le service du navigateur (Google, Apple, Microsoft) :
 * l'accord est donc demandé une fois par appareil. (La question « transcription locale possible ? » n'est pas posée au navigateur : elle fait planter certains Chromium.) L'application ne reçoit que le texte et ne garde aucun son.
 */
interface Result { isFinal: boolean; 0: { transcript: string } }
interface Recognizer {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number
  onresult: ((e: { results: ArrayLike<Result> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null
  start(): void; stop(): void; abort(): void
}
type Maker = new () => Recognizer
const maker = (): Maker | undefined => { const w = window as unknown as Record<string, Maker | undefined>; return w.SpeechRecognition ?? w.webkitSpeechRecognition }
export const canListen = () => !!maker() && window.isSecureContext !== false

const KEY = 'douk-dictee'
export const agreed = () => { try { return localStorage.getItem(KEY) === 'oui' } catch { return false } }
export const agree = (yes: boolean) => { try { if (yes) localStorage.setItem(KEY, 'oui'); else localStorage.removeItem(KEY) } catch { /* stockage refusé : la question reviendra */ } }

const WHY: Record<string, string> = {
  'not-allowed': 'Le micro est refusé. Autorisez-le dans les réglages du navigateur pour ce site.', 'service-not-allowed': 'La dictée est désactivée sur cet appareil.', 'audio-capture': 'Aucun micro n’a été trouvé.',
  'no-speech': 'Je n’ai rien entendu. Rapprochez-vous du micro et réessayez.', network: 'La dictée a besoin d’Internet sur ce navigateur.', 'language-not-supported': 'Ce navigateur ne transcrit pas le français.',
}
/** Écoute une phrase. `heard` reçoit le texte au fil de l'eau ; la promesse rend le texte final, vide si l'écoute est annulée. */
export function listen(lang: string, heard: (text: string) => void): { stop(): void; cancel(): void; text: Promise<string> } {
  const r = new (maker()!)()
  let said = '', failed = '', dropped = false
  Object.assign(r, { lang, interimResults: true, continuous: false, maxAlternatives: 1 })
  const text = new Promise<string>((done, fail) => {
    r.onresult = (e) => { said = Array.from(e.results, (x) => x[0].transcript).join(' ').replace(/\s+/g, ' ').trim(); heard(said) }
    r.onerror = (e) => { if (e.error !== 'aborted') failed = WHY[e.error] ?? 'La dictée s’est interrompue. Réessayez.' }
    r.onend = () => (dropped ? done('') : failed && !said ? fail(new Error(failed)) : done(said))
  })
  r.start()
  return { stop: () => r.stop(), cancel: () => { dropped = true; r.abort() }, text }
}
