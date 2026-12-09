import { useId } from 'react'

// 与 public/logo.svg 完全一致的品牌 Logo（内联，避免 file:// / Capacitor 下的路径问题）
export default function Logo({ size = 32, rounded = true, className = '' }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" fill="none" className={className} aria-label="QuantMind">
      <defs>
        <linearGradient id={`bg${id}`} x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5B44D4" />
          <stop offset="100%" stopColor="#4430B8" />
        </linearGradient>
        <linearGradient id={`bolt${id}`} x1="200" y1="100" x2="320" y2="420" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#E8E0FF" />
        </linearGradient>
      </defs>
      {rounded && <rect x="16" y="16" width="480" height="480" rx="112" fill={`url(#bg${id})`} />}
      <path d="M256 96c-88.4 0-160 71.6-160 160s71.6 160 160 160c35.2 0 67.7-11.4 94.1-30.7l37.9 37.9c6.2 6.2 16.4 6.2 22.6 0s6.2-16.4 0-22.6l-37.9-37.9C391.6 335.7 416 296 416 256c0-88.4-71.6-160-160-160z" fill="none" stroke="white" strokeWidth="40" strokeLinejoin="round" />
      <path d="M280 168l-56 96h40l-16 80 64-104h-44l12-72z" fill={`url(#bolt${id})`} />
      <circle cx="196" cy="216" r="8" fill="white" opacity="0.6" />
      <circle cx="320" cy="296" r="8" fill="white" opacity="0.6" />
      <circle cx="216" cy="336" r="6" fill="white" opacity="0.4" />
    </svg>
  )
}
