import { defineConfig, searchForWorkspaceRoot } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

export default defineConfig({
  plugins: [uni()],
  resolve: { dedupe: ['@microsoft/signalr'] },
  server: {
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), '../web/src/domain'] },
    proxy: {
      '/api': { target: 'http://127.0.0.1:5177', ws: true },
    },
  },
})
