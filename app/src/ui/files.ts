export function download(content: string, name: string, type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}
const KEY = 'ffos-derniere-sauvegarde'
export const lastBackup = (): string | null => localStorage.getItem(KEY)
export const markBackup = (day: string) => localStorage.setItem(KEY, day)
