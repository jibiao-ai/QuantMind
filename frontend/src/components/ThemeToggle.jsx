import { Sun, Moon, Monitor } from 'lucide-react'
import useStore from '../store/useStore'
import { cn } from '../lib/utils'

const OPTIONS = [
  { key: 'light', label: '浅色', icon: Sun },
  { key: 'dark', label: '深色', icon: Moon },
  { key: 'system', label: '跟随系统', icon: Monitor },
]

// 三段式主题切换：仅图标（名称在 title / aria-label）。轨道 r8 + 内边距 0 → 选中块 r8-0=8，与外框贴合；
// 选中块用 card 表面 + 淡边框区分，不用阴影
export default function ThemeToggle({ compact = false, className }) {
  const { themeMode, setTheme } = useStore()
  return (
    <div role="radiogroup" aria-label="主题" className={cn('flex h-8 items-stretch overflow-hidden rounded-md border bg-muted', className)}>
      {OPTIONS.map(({ key, label, icon: Icon }) => {
        const active = themeMode === key
        return (
          <button
            key={key}
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            onClick={() => setTheme(key)}
            className={cn(
              'flex flex-1 items-center justify-center transition-colors',
              active ? 'bg-card text-foreground' : 'text-muted-foreground hover:text-foreground',
              compact && 'w-8 flex-none'
            )}
          >
            <Icon size={16} />
          </button>
        )
      })}
    </div>
  )
}
