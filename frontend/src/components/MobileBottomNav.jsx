import useStore from '../store/useStore'
import { LayoutDashboard, TrendingUp, Star, Brain, Flame } from 'lucide-react'
import { cn } from '../lib/utils'

const navItems = [
  { key: 'dashboard', label: '看板', icon: LayoutDashboard },
  { key: 'realtime', label: '行情', icon: TrendingUp },
  { key: 'watchlist', label: '自选', icon: Star },
  { key: 'stock-decision', label: '决策', icon: Brain },
  { key: 'hot-list', label: '热榜', icon: Flame },
]

// 底栏高 56（= 图标容器 32 + 文字 16 + 间距 4 + 上下内边距 4）；5 个等宽项目，图标 16、容器 40×24 居中
export default function MobileBottomNav() {
  const { currentPage, setCurrentPage } = useStore()
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-card md:hidden"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      <div className="flex h-14 items-stretch">
        {navItems.map((item) => {
          const Icon = item.icon
          const active = currentPage === item.key
          return (
            <button
              key={item.key}
              onClick={() => setCurrentPage(item.key)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex flex-1 flex-col items-center justify-center gap-1 transition-colors',
                active ? 'text-primary' : 'text-gray-500'
              )}
            >
              <span className={cn('flex h-6 w-10 items-center justify-center rounded-sm border transition-colors', active ? 'border-primary/20 bg-accent' : 'border-transparent')}>
                <Icon size={16} />
              </span>
              <span className={cn('text-xs', active && 'font-semibold')}>{item.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
