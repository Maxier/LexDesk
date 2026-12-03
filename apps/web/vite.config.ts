import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({mode}) => ({
  define: {
    __VUE_OPTIONS_API__: true,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },
  server: {
    host: '127.0.0.1',
    port: 5178,
    strictPort: true,
    proxy: { '/api': loadEnv(mode, '.', 'LEXDESK_').LEXDESK_API_URL || 'http://127.0.0.1:5088' },
  },
}))

