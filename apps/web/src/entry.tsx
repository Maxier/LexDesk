import { createRoot } from 'react-dom/client'
const mode = new URLSearchParams(window.location.search).get('mode')
// Only local development and browser fixtures may use offline sample identities.
const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
const sample = local && mode === 'demo' && !document.querySelector('meta[name="lexdesk-commit"]')
if (mode === 'connected') {
  void import('./main')
} else {
  void import('./demo/App').then(({ default: DemoApp }) =>
    createRoot(document.getElementById('root')!).render(<DemoApp live={!sample} />),
  )
}
