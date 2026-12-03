import type { ConfigProviderProps } from 'antd'
import './drawers.css'

export const drawerTheme: ConfigProviderProps['drawer'] = {
  closable: { placement: 'end' },
  classNames: {
    wrapper: 'lex-drawer-wrapper',
    section: 'lex-drawer',
    header: 'lex-drawer-header',
    body: 'lex-drawer-body',
    footer: 'lex-drawer-footer',
  },
}
