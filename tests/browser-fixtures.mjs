import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js'

// These clients use their own Playwright fixtures. Never forward a write to the development OA.
const vite=await createServer({
  root:fileURLToPath(new URL('../apps/web/',import.meta.url)),configFile:false,
  esbuild:{jsx:'automatic'},server:{host:'127.0.0.1',port:0},logLevel:'error',
  plugins:[{name:'isolated-login',configureServer(server){
    server.middlewares.use('/api',(req,res)=>{
      res.statusCode=req.url==='/auth/me'?401:404
      res.end()
    })
  }}],
})
try {
  await vite.listen()
  const url='http://127.0.0.1:'+vite.httpServer.address().port
  const files=['apple-workspace','horizon-workspace','dictionary-browser','intake-team-browser','mobile-login-puzzle','timeline-themes-browser','release-notice-browser']
  const runner=spawn(process.execPath,['--test','--test-concurrency=1',...files.map(f=>'tests/'+f+'.mjs')],{
    stdio:'inherit',env:{...process.env,LEXDESK_WEB_URL:url},
  })
  process.exitCode=await new Promise((resolve,reject)=>{
    runner.once('error',reject)
    runner.once('close',code=>resolve(code ?? 1))
  })
} finally {await vite.close()}
