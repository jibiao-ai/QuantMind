// 给 JS 里需要「具体颜色字符串」的场景（图表 stroke / fill、内联 style）使用。
// 全部指向 styles/tokens.css 的主题变量，随浅色 / 深色自动切换；不要再写十六进制色值。
const t = (name) => `rgb(var(--${name}))`

export const c = {
  primary: t('primary'), brand: t('brand-500'), brandSoft: t('brand-50'), brandLine: t('brand-200'),
  up: t('up'), down: t('down'), warn: t('warn'),
  red: t('red-500'), green: t('green-500'), amber: t('amber-500'), blue: t('blue-500'),
  orange: t('orange-500'), violet: t('violet-500'), pink: t('pink-500'), cyan: t('cyan-500'),
  emerald: t('emerald-500'), indigo: t('indigo-500'), purple: t('purple-500'),
  text: t('foreground'), muted: t('muted-foreground'),
  axis: t('gray-400'), grid: t('gray-100'), line: t('border'), surface: t('card'), page: t('background'),
}

// 直接按变量名取色（JSX 内联 style 用）：cv('card') / cv('up', 0.85)
export const cv = (name, alpha = 1) => (alpha === 1 ? `rgb(var(--${name}))` : `rgb(var(--${name}) / ${alpha})`)

// 给颜色加透明度：a(c.primary, 0.12) → rgb(var(--primary) / 0.12)；仅用于 t() 生成的变量色
export const a = (color, alpha) =>
  typeof color === 'string' && color.startsWith('rgb(var(') ? color.replace(/\)$/, ` / ${alpha})`) : color

// 取变量的实际 rgb 值（Canvas 无法解析 var()，需要具体颜色）。订阅 resolvedTheme 后调用以便主题切换时重绘。
export const resolveColor = (name, alpha = 1) => {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim()
  return raw ? `rgb(${raw.split(/\s+/).join(' ')} / ${alpha})` : 'gray' // design-ignore: 变量缺失时的兜底色
}

// Canvas 不认识 var()：用元素的计算样式取具体值。传入 canvas 元素本身，这样放在局部 .dark 容器
// （如「小樊精选」全屏）里的画布也能取到该容器内的主题色。
export const canvasColors = (el) => {
  const cs = getComputedStyle(el || document.documentElement)
  return (name, alpha = 1) => {
    const raw = cs.getPropertyValue(`--${name}`).trim()
    if (!raw) return 'gray' // design-ignore: 变量缺失时的兜底色
    const rgb = raw.split(/\s+/).join(' ')
    return alpha === 1 ? `rgb(${rgb})` : `rgb(${rgb} / ${alpha})`
  }
}

// recharts <Tooltip contentStyle> 共用：表面 + 1px 边框 + 主题文字色，无阴影
export const tooltipStyle = (fontSize = 12) => ({
  background: 'rgb(var(--popover))',
  border: '1px solid rgb(var(--border-strong))',
  borderRadius: 'var(--radius-2)',
  fontSize,
  color: 'rgb(var(--popover-foreground))',
  boxShadow: 'none',
})
