import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { postAuth } from './auth/postAuth'
import { defaultTheme, themes, themeKey as preference, type ThemeKey as Preference } from './domain/appearance'
import { BulbOutlined, CheckOutlined, CloudOutlined, DashboardOutlined, DesktopOutlined, MoonOutlined, SkinOutlined, SunOutlined } from '@ant-design/icons'
import { Button, ConfigProvider, Dropdown, theme, type ThemeConfig } from 'antd'
import { Provider as MotionProvider } from '@rc-component/motion'
import zhCN from 'antd/locale/zh_CN'
import { drawerTheme } from './drawerTheme'
import { useReducedMotion } from './interaction'
import { GlassOptics } from './GlassOptics'
import './appearance.css'
import './glassWorkspace.css'
import './cockpit.css'
import './motion.css'
import './horizon.css'

const storageKey = 'lexdesk.appearance'
const icons = { horizon: SkinOutlined, white: SunOutlined, light: BulbOutlined, mist: CloudOutlined, cockpit: DashboardOutlined, dark: MoonOutlined, system: DesktopOutlined }
type Material = 'default' | 'white' | 'mist' | 'cockpit' | 'horizon'

const AppearanceContext = createContext({ dark: false, mode: 'horizon' as Preference, material: 'horizon' as Material, select: (_: Preference) => {},
  bindAccount: (_id: string | null, _appearance?: string | null) => {} })
export const useAppearance = () => useContext(AppearanceContext)

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState(() => {
    try { return preference(localStorage.getItem(storageKey)) } catch { return preference(null) }
  })
  const [media] = useState(() => window.matchMedia('(prefers-color-scheme: dark)'))
  const [systemDark, setSystemDark] = useState(media.matches)
  const reduceMotion = useReducedMotion()
  const account = useRef<string | null>(null)
  const writes = useRef(Promise.resolve())
  const bindAccount = useCallback((id: string | null, appearance?: string | null) => {
    const firstLogin = id && id !== account.current
    account.current = id
    if (id && appearance) setMode(preference(appearance))
    if (firstLogin && !appearance) {
      let stored: string | null = null
      try { stored = localStorage.getItem(storageKey+'.'+id) ?? localStorage.getItem(storageKey) } catch { /* Storage can be disabled. */ }
      setMode(preference(stored))
      if (stored && appearance === null) writes.current = writes.current.then(async () => {
        if (account.current === id) await postAuth('appearance', { mode: preference(stored), accountId: id, initial: true })
      }).catch(() => {})
    }
  }, [])
  const dark = mode === 'system' ? systemDark : mode === 'dark'
  const horizon = mode === 'horizon'
  const material: Material = horizon || mode === 'white' || mode === 'mist' || mode === 'cockpit' ? mode : 'default'
  const white = material === 'white'

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.material = material
  }, [dark, material])
  useEffect(() => {
    const syncSystem = () => setSystemDark(media.matches)
    const syncTabs = (event: StorageEvent) => {
      const key = account.current ? storageKey+'.'+account.current : storageKey
      if (event.key === key || event.key === null) setMode(preference(event.newValue))
    }
    media.addEventListener('change', syncSystem)
    syncSystem()
    window.addEventListener('storage', syncTabs)
    return () => {
      media.removeEventListener('change', syncSystem)
      window.removeEventListener('storage', syncTabs)
    }
  }, [media])

  function select(value: Preference) {
    const id = account.current
    setMode(value)
    try { localStorage.setItem(id ? storageKey+'.'+id : storageKey, value) } catch { /* Keep the selection for this session. */ }
    if (id) writes.current = writes.current.then(async () => {
      if (account.current !== id) return
      const response = await postAuth('appearance', { mode: value, accountId: id })
      if (!response.ok) throw Error()
    }).catch(() => { if (account.current === id) void import('antd').then(({ message }) => message.error('主题未同步，请重新选择')) })
  }
  const accent = horizon ? '#114fd6' : dark ? '#9fd1ff' : white ? '#0066cc' : material === 'cockpit' ? '#2454eb' : '#195b9c'
  const surface = dark ? '#222b3a' : white || horizon ? '#ffffff' : material === 'mist' ? '#eaf0f4' : '#f4f8fc'
  const appTheme: ThemeConfig = {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      motionDurationFast: reduceMotion ? '0s' : '0.12s', motionDurationMid: reduceMotion ? '0s' : '0.18s',
      motionDurationSlow: reduceMotion ? '0s' : '0.24s', motionEaseOut: 'cubic-bezier(.2,.75,.25,1)',
      colorPrimary: accent, colorLink: accent, colorInfo: accent,
      colorText: dark ? '#edf2fc' : white ? '#1d1d1f' : '#1d2432',
      colorTextSecondary: dark ? '#bfccde' : white ? '#595960' : '#47546b',
      colorTextPlaceholder: dark ? '#acbbcc' : white ? '#68686f' : '#5b677c',
      colorBgContainer: surface, colorBgElevated: surface,
      colorBgLayout: dark ? '#182131' : white ? '#f5f5f7' : material === 'mist' ? '#d8e3ea' : '#e6ebf4',
      ...(white && { colorBorder: '#c5c5cb', colorBorderSecondary: '#e1e1e5', colorPrimaryHover: '#005bb8' }),
      borderRadius: 10, borderRadiusSM: 7, borderRadiusLG: 16,
      ...(horizon && {
        colorText: '#0c1d35', colorTextSecondary: '#54667e', colorTextPlaceholder: '#65758a',
        colorBgLayout: '#f3f6fa', colorBorder: '#cbd5e2', colorBorderSecondary: '#dfe5ed',
        borderRadius: 7, borderRadiusSM: 5, borderRadiusLG: 12,
      }),
      controlHeight: 34, controlHeightLG: 44,
      fontFamily: 'var(--lex-font)',
    },
    components: {
      Layout: { bodyBg: 'transparent', headerBg: 'transparent', siderBg: 'transparent', headerPadding: '0 24px' },
      Menu: { itemBg: 'transparent', subMenuItemBg: 'transparent', itemSelectedBg: 'var(--lex-selected)', itemSelectedColor: accent, itemBorderRadius: 14 },
      Card: { headerFontSize: 16 },
      Segmented: { trackBg: 'var(--glass-well)', itemSelectedBg: 'var(--lex-surface)', itemSelectedColor: accent, trackPadding: 3 },
      Tabs: { inkBarColor: accent, itemSelectedColor: accent },
      Input: { colorBgContainer: 'var(--glass-sheet)' },
      Select: { colorBgContainer: 'var(--glass-sheet)' },
      InputNumber: { colorBgContainer: 'var(--glass-sheet)' },
      DatePicker: { colorBgContainer: 'var(--glass-sheet)' },
      Button: { fontWeight: 500, defaultShadow: 'none', primaryShadow: 'none', dangerShadow: 'none',
        defaultBg: 'var(--glass-sheet)', defaultHoverBg: 'var(--lex-selected)', primaryColor: dark ? '#182131' : '#fff' },
      Modal: { headerBg: 'transparent', contentBg: 'var(--glass-overlay)' },
      Table: { colorBgContainer: 'transparent', headerBg: 'var(--glass-well)', rowHoverBg: dark ? '#38475a' : white ? '#f4f6fa' : '#e4ecfa',
        cellPaddingBlock: 15, cellPaddingBlockMD: 10, cellPaddingBlockSM: 6,
        borderColor: 'var(--lex-line)', headerBorderRadius: horizon ? 6 : 14 },
    },
  }
  return <AppearanceContext.Provider value={{ dark, mode, material, select, bindAccount }}>
    {!white && !horizon && <GlassOptics />}
    <ConfigProvider locale={zhCN} drawer={drawerTheme} theme={appTheme}>
      {/* Keep the provider mounted so changing the OS preference preserves open forms. */}
      <MotionProvider motion={!reduceMotion}>{children}</MotionProvider>
    </ConfigProvider>
  </AppearanceContext.Provider>
}

export function ThemeMenu() {
  const { mode, select } = useAppearance()
  const current = themes.find(item => item.key === mode)!
  const Icon = icons[mode]
  return <Dropdown trigger={['click']} placement="bottomRight" menu={{
    items: themes.map(({ key, label, preview }) => ({
      key,
      label: <span className="lex-theme-option">
        <span className="lex-theme-preview" style={{ background: preview }} aria-hidden="true">
          {key === 'horizon' && <span className="lex-theme-tower" />}
        </span>
        {label}
        {key === defaultTheme && <small>默认主题</small>}
        {mode === key && <CheckOutlined aria-hidden="true" />}
      </span>,
    })),
    selectable: true, selectedKeys: [mode], onClick: ({ key }) => select(preference(key)),
  }}>
    <Button type="text" aria-label="切换主题" title={'切换主题（' + current.label + '）'} icon={<Icon aria-hidden="true" />} />
  </Dropdown>
}
