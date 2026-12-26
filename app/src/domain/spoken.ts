/** Nombres dictés ou écrits en toutes lettres : « deux mille cinq cents » devient « 2500 ». Le reste de la phrase n'est pas touché. */
const UNITS: Record<string, number> = { zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
  vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, huitante: 80, octante: 80, nonante: 90 }
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const isWord = (w: string) => w in UNITS || /^(cents?|milles?|millions?)$/.test(w)

/** Valeur d'une suite de mots de nombre, ou null si elle n'en forme pas un. */
function valueOf(list: string[]): number | null {
  let total = 0, group = 0
  for (const w of list) {
    if (w === 'et') continue
    if (/^\d+$/.test(w)) group += Number(w)
    else if (/^cents?$/.test(w)) group = (group || 1) * 100
    else if (/^milles?$/.test(w)) { total += (group || 1) * 1000; group = 0 }
    else if (/^millions?$/.test(w)) { total = (total + (group || 1)) * 1_000_000; group = 0 }
    else if (/^vingts?$/.test(w) && group % 100 === 4) group += 76
    else group += UNITS[w]!
  }
  return Number.isSafeInteger(total + group) ? total + group : null
}
export function digits(text: string): string {
  // « 12 500 » dicté reste groupé ; un tiret entre deux mots de nombre les sépare.
  const parts = text.replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, '$1').replace(/([a-zà-ÿ])-(?=[a-zà-ÿ])/gi, (m, a: string, i: number, s: string) => {
    const before = /[a-zà-ÿ]+$/i.exec(s.slice(0, i + 1))?.[0] ?? a, after = /^[a-zà-ÿ]+/i.exec(s.slice(i + 2))?.[0] ?? ''
    return isWord(plain(before)) && (isWord(plain(after)) || plain(after) === 'et') || plain(before) === 'et' && isWord(plain(after)) ? a + ' ' : m
  }).split(/(\s+)/)
  const out: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const run: string[] = []
    let j = i, end = i, tail = ''
    for (; j < parts.length; j += 2) {
      const m = /^([^\s,;.!?]+)([,;.!?]*)$/.exec(parts[j]!), w = plain(m?.[1] ?? '')
      const next = plain(/^[^\s,;.!?]+/.exec(parts[j + 2] ?? '')?.[0] ?? '')
      const digit = /^\d+$/.test(w) && (/^(cents?|milles?|millions?)$/.test(next) || /^(milles?|millions?)$/.test(run.at(-1) ?? ''))
      if (!(isWord(w) || digit || (w === 'et' && run.length && /^(vingt|trente|quarante|cinquante|soixante)$/.test(run.at(-1)!) && /^(un|une|onze)$/.test(next)))) break
      run.push(w); end = j; tail = m![2]!
      if (tail) break
    }
    const value = run.length && !(run.length === 1 && /^(un|une|neuf)$/.test(run[0]!)) ? valueOf(run) : null
    if (value === null) { out.push(parts[i]!); continue }
    out.push(String(value) + tail); i = end
  }
  return out.join('').replace(/(\d+)\s+(dollars?)\s+(\d{1,2})(?!\d)(\s+cents?\b)?/gi, (_m, a: string, d: string, b: string) => `${a},${b.padStart(2, '0')} ${d}`)
}
