import { Sun, Moon, Monitor } from 'lucide-react'
import useStore from '../store/useStore'
import Segmented from './ui/segmented'
import { cn } from '../lib/utils'

const OPTIONS = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
]

// 三段式主题切换（DawnUI 弹性分段）：仅图标，名称在 title / aria-label
export default function ThemeToggle({ compact = false, className }) {
  const { themeMode, setTheme } = useStore()
  if (compact) {
    // 收起侧栏时：单按钮循环切换
    const i = OPTIONS.findIndex((o) => o.value === themeMode)
    const cur = OPTIONS[i < 0 ? 2 : i]
    const next = OPTIONS[(OPTIONS.indexOf(cur) + 1) % OPTIONS.length]
    const Icon = cur.icon
    return (
      <button
        onClick={() => setTheme(next.value)}
        title={`主题：${cur.label}（点击切换为${next.label}）`}
        aria-label="切换主题"
        className={cn('press mx-auto flex size-8 items-center justify-center rounded-full bg-sunken text-fg-muted hover:text-foreground', className)}
      >
        <Icon size={16} />
      </button>
    )
  }
  return (
    <Segmented
      role="radiogroup"
      ariaLabel="主题"
      iconOnly
      fill
      options={OPTIONS}
      value={themeMode}
      onChange={setTheme}
      className={className}
    />
  )
}
