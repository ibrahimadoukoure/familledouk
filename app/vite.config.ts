import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

/** N'autorise que le script intégré, par son empreinte. Connexions possibles : le site lui-même et le serveur de partage, s'il est configuré. */
const csp = (server: string): Plugin => ({
  name: 'csp', apply: 'build', enforce: 'post',
  generateBundle: {
    order: 'post',
    handler(_o, bundle) {
      for (const f of Object.values(bundle)) {
        if (f.type !== 'asset' || !f.fileName.endsWith('.html')) continue
        const html = String(f.source)
        const hashes = [...html.matchAll(/<script\b(?![^>]*\bid="lecture-)[^>]*>([\s\S]*?)<\/script>/g)]
          .map((m) => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`)
        if (!hashes.length) throw new Error('CSP : aucun script intégré trouvé')
        const policy = `default-src 'none'; script-src ${hashes.join(' ')} 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: 'self'; font-src data:; manifest-src 'self'; worker-src 'self' blob:; connect-src ${server ? `'self' ${new URL(server).origin}` : "'self'"}; base-uri 'none'; form-action 'none'`
        f.source = html.replace('<!--CSP-->', () => `<meta http-equiv="Content-Security-Policy" content="${policy}">`)
      }
    },
  },
})

/**
 * Lecture des reçus sur l'appareil : moteur Tesseract et données du français, tirés des paquets npm.
 * Sur le site, trois fichiers chargés à la première lecture. Avec LECTURE=integree, ils entrent dans la page, qui fonctionne alors seule.
 */
const receipts = (inside: boolean): Plugin => ({
  name: 'lecture-des-recus', apply: 'build', enforce: 'post',
  generateBundle: {
    order: 'post',
    handler(_o, bundle) {
      const from = (p: string) => readFileSync(new URL('node_modules/' + p, import.meta.url))
      // Le moteur reçoit son code compilé par message : aucun chargement extérieur n'est possible.
      const engine = `self.addEventListener('message', (e) => { if (e.data.binaire) { self.binaire = e.data.binaire; e.stopImmediatePropagation() } });\n${from('tesseract.js-core/tesseract-core-simd-lstm.js')}\n;{ const moteur = TesseractCore; TesseractCore = (o) => moteur({ ...o, wasmBinary: self.binaire }) }\n${from('tesseract.js/dist/worker.min.js')}`
      const files: Record<string, Buffer> = { moteur: gzipSync(engine, { level: 9 }), code: gzipSync(from('tesseract.js-core/tesseract-core-simd-lstm.wasm'), { level: 9 }), francais: from('@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz') }
      for (const [name, source] of Object.entries(files)) {
        if (!inside) { this.emitFile({ type: 'asset', fileName: `lecture-${name}.bin`, source }); continue }
        for (const f of Object.values(bundle)) if (f.type === 'asset' && f.fileName.endsWith('.html')) f.source = String(f.source).replace('</body>', () => `<script type="application/octet-stream" id="lecture-${name}">${source.toString('base64')}</script>\n</body>`)
      }
    },
  },
})

/** Numéro publié à côté de la page : un appareil resté sur une ancienne version le lit et se met à jour. */
const { version } = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')) as { version: string }
const published = (): Plugin => ({ name: 'version-publiee', apply: 'build', generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version }) }) } })

export default defineConfig(({ mode }) => ({
  base: './',
  define: { __VERSION__: JSON.stringify(version) },
  plugins: [react(), viteSingleFile(), published(), receipts(process.env.LECTURE === 'integree'), csp(loadEnv(mode, process.cwd(), 'VITE_').VITE_SYNC_URL ?? '')],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  test: { include: ['tests/unit/**/*.test.ts'] },
}))
