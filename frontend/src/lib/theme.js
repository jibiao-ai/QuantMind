// 主题：light / dark / system。取值全部来自 styles/tokens.css 的变量，这里只负责切换 .dark 类。
// 注意：index.html 里有一段等价的首帧脚本，修改存储键或判定逻辑时两处要同步。
import { registerPlugin } from '@capacitor/core'

const KEY = 'theme'
// design-ignore: 原生状态栏 / Electron 窗口只接受十六进制，值必须与 tokens.css 的 --background 保持一致
export const THEME_BG = { light: '#F8F9FC', dark: '#121418' }

// 原生壳：Android(Capacitor) 状态栏 / Windows、macOS(Electron) 窗口底色
const StatusBar = registerPlugin('StatusBar')
const isNative = () => !!window.Capacitor?.isNativePlatform?.()

export const getThemeMode = () => {
  const m = localStorage.getItem(KEY)
  return m === 'light' || m === 'dark' ? m : 'system'
}

export const resolveTheme = (mode = getThemeMode()) =>
  mode === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode

export function applyTheme(mode = getThemeMode()) {
  const theme = resolveTheme(mode)
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_BG[theme])

  if (isNative()) {
    StatusBar.setBackgroundColor({ color: THEME_BG[theme] }).catch(() => {})
    StatusBar.setStyle({ style: theme === 'dark' ? 'DARK' : 'LIGHT' }).catch(() => {})
  }
  window.electronAPI?.setTheme?.(mode)
  return theme
}

export function setThemeMode(mode) {
  if (mode === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, mode)
  return applyTheme(mode)
}

// 跟随系统时，系统主题变化立即生效
export function watchSystemTheme(onChange) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const h = () => { if (getThemeMode() === 'system') onChange(applyTheme('system')) }
  mq.addEventListener?.('change', h)
  return () => mq.removeEventListener?.('change', h)
}
