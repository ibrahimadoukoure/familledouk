/**
 * Lecture d'un reçu photographié, entièrement sur l'appareil (moteur Tesseract). La photo n'est ni envoyée ni conservée :
 * elle est préparée en mémoire, lue, puis oubliée.
 */
const unzip = async (b: Uint8Array<ArrayBuffer>) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
async function part(name: 'moteur' | 'code' | 'francais'): Promise<Uint8Array<ArrayBuffer>> {
  const inside = document.getElementById('lecture-' + name)
  if (inside) return Uint8Array.from(atob(inside.textContent!), (c) => c.charCodeAt(0))
  const r = await fetch(`lecture-${name}.bin`).catch(() => null)
  if (!r?.ok) throw new Error('Le module de lecture n’a pas pu être chargé. Vérifiez la connexion, puis réessayez.')
  return new Uint8Array(await r.arrayBuffer())
}

type Report = (step: string) => void
let engine: Promise<(image: Uint8Array, report: Report) => Promise<string>> | null = null
async function start() {
  const [script, code, french] = await Promise.all([part('moteur').then(unzip), part('code').then(unzip), part('francais')])
  const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' })), worker = new Worker(url)
  const jobs = new Map<string, { done: (v: unknown) => void; fail: (e: Error) => void; progress?: (n: number) => void }>()
  let n = 0
  const drop = () => { engine = null; worker.terminate(); URL.revokeObjectURL(url); for (const j of jobs.values()) j.fail(new Error('La lecture s’est interrompue. Réessayez avec une photo plus nette ou plus petite.')) }
  worker.onerror = drop
  worker.onmessage = ({ data }: MessageEvent<{ jobId: string; status: string; data: unknown }>) => {
    const j = jobs.get(data.jobId)
    if (data.status === 'progress') return j?.progress?.((data.data as { progress: number }).progress)
    jobs.delete(data.jobId)
    if (data.status === 'resolve') j?.done(data.data); else j?.fail(new Error('Cette image n’a pas pu être lue.'))
  }
  const call = (action: string, payload: object, progress?: (n: number) => void) => new Promise<unknown>((done, fail) => { const jobId = String(++n); jobs.set(jobId, { done, fail, ...(progress ? { progress } : {}) }); worker.postMessage({ workerId: 'recu', jobId, action, payload }) })
  worker.postMessage({ binaire: code })
  await call('load', { options: { lstmOnly: true, corePath: '', logging: false } })
  await call('loadLanguage', { langs: [{ code: 'fra', data: french }], options: { cacheMethod: 'none', gzip: true, lstmOnly: true } })
  await call('initialize', { langs: 'fra', oem: 1, config: {} })
  // Un seul bloc : sinon la colonne des prix, écartée des libellés, peut être ignorée.
  await call('setParameters', { params: { tessedit_pageseg_mode: '6', preserve_interword_spaces: '1', user_defined_dpi: '300' } })
  return async (image: Uint8Array, report: Report) => ((await call('recognize', { image, options: { rotateAuto: true }, output: { text: true } }, (p) => report(`Lecture du reçu : ${Math.round(p * 100)} %`))) as { text: string }).text
}

/** Agrandit ou réduit, passe en gris et corrige les ombres : chaque point est comparé à la clarté du papier autour de lui. */
async function prepare(file: Blob, again: boolean): Promise<Uint8Array> {
  const photo = await createImageBitmap(file).catch(() => { throw new Error('Ce fichier n’est pas une image lisible.') })
  const scale = Math.min(2400 / Math.max(photo.width, photo.height), Math.max(1, 1100 / photo.width)) * (again ? 0.82 : 1), w = Math.max(1, Math.round(photo.width * scale)), h = Math.max(1, Math.round(photo.height * scale))
  const sheet = (a: number, b: number) => { const c = document.createElement('canvas'); c.width = a; c.height = b; const x = c.getContext('2d', { willReadFrequently: true })!; x.imageSmoothingQuality = 'high'; return { c, x } }
  const main = sheet(w, h), small = sheet(Math.max(1, Math.round(w / 40)), Math.max(1, Math.round(h / 40))), paper = sheet(w, h)
  main.x.fillStyle = '#fff'; main.x.fillRect(0, 0, w, h); main.x.drawImage(photo, 0, 0, w, h); photo.close()
  small.x.drawImage(main.c, 0, 0, small.c.width, small.c.height); paper.x.drawImage(small.c, 0, 0, w, h)
  const a = main.x.getImageData(0, 0, w, h), b = paper.x.getImageData(0, 0, w, h).data, d = a.data, grey = (p: Uint8ClampedArray, i: number) => p[i]! * 0.3 + p[i + 1]! * 0.59 + p[i + 2]! * 0.11
  for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, ((grey(d, i) / Math.max(40, grey(b, i))) * 255 - (again ? 60 : 90)) * (again ? 1.35 : 1.7))); d[i] = d[i + 1] = d[i + 2] = v }
  main.x.putImageData(a, 0, 0)
  const png = await new Promise<Blob | null>((done) => main.c.toBlob(done, 'image/png'))
  for (const s of [main, small, paper]) s.c.width = s.c.height = 0
  if (!png) throw new Error('Cette image n’a pas pu être préparée.')
  return new Uint8Array(await png.arrayBuffer())
}

/** Sur un fichier ouvert sans site, le module doit être dans la page. */
export const canRead = () => typeof WebAssembly === 'object' && typeof DecompressionStream === 'function' && (location.protocol.startsWith('http') || !!document.getElementById('lecture-moteur'))
/** `again` : seconde lecture, à une autre taille et un autre contraste, pour confirmer un montant. */
export async function readImage(file: Blob, report: Report, again = false): Promise<string> {
  report(again ? 'Seconde lecture du total' : 'Préparation de l’image')
  const image = await prepare(file, again)
  report('Ouverture du module de lecture')
  engine ??= start()
  try { return await (await engine)(image, report) } catch (e) { engine = null; throw e }
}
