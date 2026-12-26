// The two clients share account keys and labels. Each one supplies its own tower artwork.
export const themes = [
  { key: 'horizon', label: '寰宇', preview: '#0b2346' },
  { key: 'white', label: '白色', preview: '#fff' },
  { key: 'light', label: '浅色', preview: 'linear-gradient(125deg,#f2faff,#9ac8ef)' },
  { key: 'mist', label: '雾白玻璃', preview: 'linear-gradient(135deg,#adc5d3,#f4fafc 48%,#b8d3e0)' },
  { key: 'cockpit', label: '冰蓝座舱', preview: 'linear-gradient(135deg,#daeaff,#8eaeff)' },
  { key: 'dark', label: '深色', preview: 'linear-gradient(135deg,#101b2b,#364d69)' },
  { key: 'system', label: '跟随系统', preview: 'linear-gradient(120deg,#f3f6fa 49%,#222b3a 51%)' },
] as const
export type ThemeKey = typeof themes[number]['key']
export const defaultTheme: ThemeKey = 'horizon'
export function themeKey(value: unknown): ThemeKey {
  return themes.find(item => item.key === value)?.key ?? defaultTheme
}
