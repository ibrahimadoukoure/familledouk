import { createHash } from 'node:crypto'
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
        const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
          .map((m) => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`)
        if (!hashes.length) throw new Error('CSP : aucun script intégré trouvé')
        const policy = `default-src 'none'; script-src ${hashes.join(' ')}; style-src 'unsafe-inline'; img-src data: 'self'; manifest-src 'self'; worker-src 'self'; connect-src ${server ? `'self' ${new URL(server).origin}` : "'self'"}; base-uri 'none'; form-action 'none'`
        f.source = html.replace('<!--CSP-->', () => `<meta http-equiv="Content-Security-Policy" content="${policy}">`)
      }
    },
  },
})

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), viteSingleFile(), csp(loadEnv(mode, process.cwd(), 'VITE_').VITE_SYNC_URL ?? '')],
  build: { outDir: '../v2', emptyOutDir: true, target: 'es2022' },
  test: { include: ['tests/unit/**/*.test.ts'] },
}))
