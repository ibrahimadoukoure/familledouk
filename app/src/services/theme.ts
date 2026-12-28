/** Apparence choisie sur cet appareil : celle du téléphone, claire ou sombre. */
import { recall, remember } from './remember'

export type Theme = 'auto' | 'clair' | 'sombre'
export const currentTheme = (): Theme => { const t = recall('theme'); return t === 'clair' || t === 'sombre' ? t : 'auto' }
const night = () => matchMedia('(prefers-color-scheme:dark)')
export function applyTheme(t: Theme = currentTheme()): void {
  const dark = t === 'sombre' || (t === 'auto' && night().matches)
  document.documentElement.dataset.theme = dark ? 'sombre' : 'clair'
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0b1413' : '#f2f5f4')
}
export const setTheme = (t: Theme) => { remember('theme', t === 'auto' ? '' : t); applyTheme(t) }
export const watchTheme = () => { applyTheme(); night().addEventListener('change', () => applyTheme()) }
