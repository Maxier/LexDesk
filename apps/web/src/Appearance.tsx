import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { CloudOutlined, DashboardOutlined, DesktopOutlined, MoonOutlined, SunOutlined } from '@ant-design/icons'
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

const storageKey = 'lexdesk.appearance'
const options = [
  { key: 'light', label: '浅色', icon: <SunOutlined aria-hidden="true" /> },
  { key: 'mist', label: '雾白玻璃', icon: <CloudOutlined aria-hidden="true" /> },
  { key: 'cockpit', label: '冰蓝座舱', icon: <DashboardOutlined aria-hidden="true" /> },
  { key: 'dark', label: '深色', icon: <MoonOutlined aria-hidden="true" /> },
  { key: 'system', label: '跟随系统', icon: <DesktopOutlined aria-hidden="true" /> },
] as const
type Preference = typeof options[number]['key']
type Material = 'default' | 'mist' | 'cockpit'

function preference(value: string | null): Preference {
  return options.find(item => item.key === value)?.key ?? 'light'
}

const AppearanceContext = createContext({ dark: false, mode: 'light' as Preference, material: 'default' as Material, select: (_: Preference) => {} })
export const useAppearance = () => useContext(AppearanceContext)

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState(() => {
    try { return preference(localStorage.getItem(storageKey)) } catch { return 'light' as const }
  })
  const [media] = useState(() => window.matchMedia('(prefers-color-scheme: dark)'))
  const [systemDark, setSystemDark] = useState(media.matches)
  const reduceMotion = useReducedMotion()
  const dark = mode === 'system' ? systemDark : mode === 'dark'
  const material = mode === 'mist' || mode === 'cockpit' ? mode : 'default'

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.material = material
  }, [dark, material])
  useEffect(() => {
    const syncSystem = () => setSystemDark(media.matches)
    const syncTabs = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setMode(preference(event.newValue))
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
    setMode(value)
    try { localStorage.setItem(storageKey, value) } catch { /* Keep the selection for this session. */ }
  }
  const accent = dark ? '#9fd1ff' : material === 'cockpit' ? '#2454eb' : '#1c609c'
  const surface = dark ? '#222b3a' : material === 'mist' ? '#eaf0f4' : '#fcfdff'
  const appTheme: ThemeConfig = {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      ...(reduceMotion && { motionDurationFast: '0s', motionDurationMid: '0s', motionDurationSlow: '0s' }),
      colorPrimary: accent, colorLink: accent, colorInfo: accent,
      colorText: dark ? '#edf2fc' : '#1d2432',
      colorTextSecondary: dark ? '#bfccde' : '#47546b',
      colorTextPlaceholder: dark ? '#acbbcc' : '#5b677c',
      colorBgContainer: surface, colorBgElevated: surface,
      colorBgLayout: dark ? '#182131' : material === 'mist' ? '#d8e3ea' : '#e6ebf4',
      borderRadius: 12, borderRadiusSM: 8, borderRadiusLG: 20,
      fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif',
    },
    components: {
      Layout: { bodyBg: 'transparent', headerBg: 'transparent', siderBg: 'transparent', headerPadding: '0 24px' },
      Menu: { itemBg: 'transparent', subMenuItemBg: 'transparent', itemSelectedBg: 'var(--lex-selected)', itemSelectedColor: accent, itemBorderRadius: 14 },
      Card: { headerFontSize: 16 },
      Input: { colorBgContainer: 'var(--glass-sheet)' },
      Select: { colorBgContainer: 'var(--glass-sheet)' },
      InputNumber: { colorBgContainer: 'var(--glass-sheet)' },
      DatePicker: { colorBgContainer: 'var(--glass-sheet)' },
      Button: { primaryShadow: 'none', primaryColor: dark ? '#182131' : '#fff' },
      Table: { colorBgContainer: 'transparent', headerBg: 'var(--glass-well)', rowHoverBg: dark ? '#38475a' : '#e4ecfa',
        borderColor: 'var(--lex-line)', headerBorderRadius: 14 },
    },
  }
  return <AppearanceContext.Provider value={{ dark, mode, material, select }}>
    <GlassOptics />
    <ConfigProvider locale={zhCN} drawer={drawerTheme} theme={appTheme}>
      {/* Keep the provider mounted so changing the OS preference preserves open forms. */}
      <MotionProvider motion={!reduceMotion}>{children}</MotionProvider>
    </ConfigProvider>
  </AppearanceContext.Provider>
}

export function ThemeMenu() {
  const { mode, select } = useAppearance()
  const current = options.find(item => item.key === mode)!
  return <Dropdown trigger={['click']} placement="bottomRight" menu={{
    items: [...options], selectable: true, selectedKeys: [mode], onClick: ({ key }) => select(preference(key)),
  }}>
    <Button type="text" aria-label="切换主题" title={'切换主题（' + current.label + '）'} icon={current.icon} />
  </Dropdown>
}
