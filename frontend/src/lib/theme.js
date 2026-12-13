// 主题与品牌色（参照 glass-design-spec）
// - 切换：<html data-theme="light|dark">；存储 localStorage.qm_theme = light / dark / system（默认 system）
// - 品牌色：localStorage.qm_brand（hex）；applyBrandColor 按当前主题换算 --primary / --brand-* / --accent 等
// - 切换后派发 window 事件 'qm-theme'（图表等监听它刷新）
// 注意：index.html 里有一段等价的首帧脚本，修改存储键或判定逻辑时两处要同步。
import { registerPlugin } from '@capacitor/core'

const KEY = 'qm_theme'
const LEGACY_KEY = 'theme'
const BRAND_KEY = 'qm_brand'

// design-ignore: 原生状态栏 / Electron 窗口只接受十六进制，值必须与 tokens.css 的 --background 保持一致
export const THEME_BG = { light: '#EEF1F6', dark: '#121418' }

// 品牌预设色只在这里出现一次，组件里一律用 bg-primary / text-primary 等语义类
export const BRAND_PRESETS = [
  { key: 'violet', label: '量子紫', hex: '#735AED' }, // design-ignore: 品牌预设
  { key: 'ocean', label: '海蓝', hex: '#2F6BFF' }, // design-ignore: 品牌预设
  { key: 'teal', label: '青碧', hex: '#0EA5A4' }, // design-ignore: 品牌预设
  { key: 'rose', label: '玫红', hex: '#E5489A' }, // design-ignore: 品牌预设
  { key: 'amber', label: '琥珀', hex: '#D97706' }, // design-ignore: 品牌预设
]
export const DEFAULT_BRAND = BRAND_PRESETS[0].hex

const StatusBar = registerPlugin('StatusBar')
const isNative = () => !!window.Capacitor?.isNativePlatform?.()

export const getThemeMode = () => {
  const m = localStorage.getItem(KEY) || localStorage.getItem(LEGACY_KEY)
  return m === 'light' || m === 'dark' ? m : 'system'
}

export const resolveTheme = (mode = getThemeMode()) =>
  mode === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode

// ---------------------------------------------------------------- 品牌色换算
const hexToRgb = (hex) => {
  const h = String(hex || '').replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const n = parseInt(full, 16)
  if (Number.isNaN(n) || full.length !== 6) return null
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t))
const W = [255, 255, 255]
const K = [0, 0, 0]
const DARK_BG = [18, 20, 24]
const LIGHT_BG = [238, 241, 246]
const triple = (rgb) => rgb.join(' ')

export const getBrandColor = () => localStorage.getItem(BRAND_KEY) || DEFAULT_BRAND

export function applyBrandColor(hex = getBrandColor(), theme = resolveTheme()) {
  const base = hexToRgb(hex) || hexToRgb(DEFAULT_BRAND)
  const dark = theme === 'dark'
  const primary = dark ? mix(base, W, 0.42) : base
  const text = dark ? mix(base, W, 0.62) : mix(base, K, 0.22)
  const on = dark ? DARK_BG : W
  const bg = dark ? DARK_BG : LIGHT_BG
  // 色阶：浅色 50→900 由浅到深；深色 50–300 是暗底色调、400+ 为提亮色
  const ramp = dark
    ? { 50: mix(bg, base, 0.16), 100: mix(bg, base, 0.22), 200: mix(bg, base, 0.32), 300: mix(bg, base, 0.5),
        400: primary, 500: mix(primary, W, 0.06), 600: mix(primary, W, 0.14), 700: mix(primary, W, 0.24), 800: mix(primary, W, 0.36), 900: mix(primary, W, 0.5) }
    : { 50: mix(base, W, 0.92), 100: mix(base, W, 0.84), 200: mix(base, W, 0.68), 300: mix(base, W, 0.48), 400: mix(base, W, 0.24),
        500: base, 600: mix(base, K, 0.12), 700: mix(base, K, 0.24), 800: mix(base, K, 0.36), 900: mix(base, K, 0.48) }
  const s = document.documentElement.style
  s.setProperty('--primary', triple(primary))
  s.setProperty('--ring', triple(primary))
  s.setProperty('--primary-text', triple(text))
  s.setProperty('--accent-foreground', triple(text))
  s.setProperty('--primary-foreground', triple(on))
  s.setProperty('--on-color', triple(on))
  s.setProperty('--accent', triple(dark ? mix(bg, base, 0.2) : mix(base, W, 0.9)))
  for (const [k, v] of Object.entries(ramp)) s.setProperty(`--brand-${k}`, triple(v))
}

export function setBrandColor(hex) {
  if (!hexToRgb(hex)) return
  localStorage.setItem(BRAND_KEY, hex)
  applyBrandColor(hex)
  window.dispatchEvent(new CustomEvent('qm-theme', { detail: { theme: resolveTheme(), brand: hex } }))
}

// ---------------------------------------------------------------- 主题
export function applyTheme(mode = getThemeMode()) {
  const theme = resolveTheme(mode)
  const root = document.documentElement
  root.dataset.theme = theme
  root.classList.remove('dark') // 旧版用 .dark 类；现在 .dark 只用于局部深色容器
  root.style.colorScheme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_BG[theme])
  applyBrandColor(getBrandColor(), theme)

  if (isNative()) {
    StatusBar.setBackgroundColor({ color: THEME_BG[theme] }).catch(() => {})
    StatusBar.setStyle({ style: theme === 'dark' ? 'DARK' : 'LIGHT' }).catch(() => {})
  }
  window.electronAPI?.setTheme?.(mode)
  window.dispatchEvent(new CustomEvent('qm-theme', { detail: { theme, brand: getBrandColor() } }))
  return theme
}

export function setThemeMode(mode) {
  localStorage.removeItem(LEGACY_KEY)
  if (mode === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, mode)
  return applyTheme(mode)
}

export const initTheme = () => applyTheme(getThemeMode())

// 跟随系统时，系统主题变化立即生效
export function watchSystemTheme(onChange) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const h = () => { if (getThemeMode() === 'system') onChange(applyTheme('system')) }
  mq.addEventListener?.('change', h)
  return () => mq.removeEventListener?.('change', h)
}
