import { defineConfig, searchForWorkspaceRoot } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import { weixinImages } from './build/weixin-images'

export default defineConfig({
  plugins: [uni(), process.env.UNI_PLATFORM === 'mp-weixin' && weixinImages()],
  resolve: { dedupe: ['@microsoft/signalr'] },
  server: {
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), '../web/src/domain'] },
    proxy: {
      '/api': { target: 'http://127.0.0.1:5177', ws: true },
    },
  },
})
