import { createRoot } from 'react-dom/client'
if (new URLSearchParams(window.location.search).get('mode') === 'connected') {
  void import('./main')
} else {
  void import('./demo/App').then(({ default: DemoApp }) =>
    createRoot(document.getElementById('root')!).render(<DemoApp live={new URLSearchParams(window.location.search).get('mode') !== 'demo'} />),
  )
}
