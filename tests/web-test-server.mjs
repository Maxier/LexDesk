import { fileURLToPath } from 'node:url'
import { createServer, preview } from '../apps/web/node_modules/vite/dist/node/index.js'

// Full runs exercise the same compiled app that will be packaged. A standalone
// suite can still run from source, with an independent Vite dependency cache.
export async function startWebTest(suite) {
  const dist = process.env.LEXDESK_WEB_DIST
  const http = { host: '127.0.0.1', port: 0, proxy: { '/api': { target:process.env.LEXDESK_URL, ws:true } } }
  const common = { configFile: false, logLevel: 'error' }
  const source = await createServer({
    ...common,
    root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
    cacheDir: fileURLToPath(new URL('../.local/vite-' + suite, import.meta.url)),
    esbuild: { jsx: 'automatic' },
    server: dist ? { middlewareMode: true, hmr: false, watch: null, ws: false } : http,
    optimizeDeps: dist ? { noDiscovery: true } : undefined,
  })
  let catalog
  try {
    catalog = await source.ssrLoadModule('/src/domain/catalog.ts')
    if (!dist) await source.listen()
  } catch (error) {
    await source.close()
    throw error
  }

  let vite = source
  if (dist) {
    await source.close()
    vite = await preview({ ...common, root: dist, build: { outDir: dist }, preview: http })
  }
  return { vite, catalog, base: 'http://127.0.0.1:' + vite.httpServer.address().port }
}
