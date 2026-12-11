// 品牌 Logo：纯色圆角方块 + 白色（深色主题为近黑）线条字形；颜色随主题变量切换，无渐变。
// 与 public/logo.svg（静态资源，固定浅色版）图形一致。内联以避免 file:// / Capacitor 下的路径问题。
export default function Logo({ size = 32, rounded = true, className = '' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" fill="none" className={className} aria-label="QuantMind">
      {rounded && <rect x="16" y="16" width="480" height="480" rx="112" style={{ fill: 'rgb(var(--primary))' }} />}
      <g style={{ stroke: 'rgb(var(--primary-foreground))', fill: 'rgb(var(--primary-foreground))' }}>
        <path d="M256 96c-88.4 0-160 71.6-160 160s71.6 160 160 160c35.2 0 67.7-11.4 94.1-30.7l37.9 37.9c6.2 6.2 16.4 6.2 22.6 0s6.2-16.4 0-22.6l-37.9-37.9C391.6 335.7 416 296 416 256c0-88.4-71.6-160-160-160z" fill="none" strokeWidth="40" strokeLinejoin="round" />
        <path d="M280 168l-56 96h40l-16 80 64-104h-44l12-72z" stroke="none" />
        <circle cx="196" cy="216" r="8" stroke="none" opacity="0.6" />
        <circle cx="320" cy="296" r="8" stroke="none" opacity="0.6" />
        <circle cx="216" cy="336" r="6" stroke="none" opacity="0.4" />
      </g>
    </svg>
  )
}
