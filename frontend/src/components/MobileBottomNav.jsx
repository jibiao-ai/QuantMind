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

export default function MobileBottomNav() {
  const { currentPage, setCurrentPage } = useStore()
  return (
    <nav
      className="mac-blur fixed inset-x-0 bottom-0 z-40 border-t border-border/80 md:hidden"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      <div className="flex h-[52px] items-stretch justify-around px-1">
        {navItems.map((item) => {
          const Icon = item.icon
          const active = currentPage === item.key
          return (
            <button
              key={item.key}
              onClick={() => setCurrentPage(item.key)}
              className={cn(
                'flex flex-1 flex-col items-center justify-center gap-0.5 transition-colors',
                active ? 'text-primary' : 'text-gray-400 active:text-gray-600'
              )}
            >
              <span className={cn('flex h-6 w-10 items-center justify-center rounded-full transition-colors', active && 'bg-primary/10')}>
                <Icon size={18} strokeWidth={active ? 2.3 : 1.8} />
              </span>
              <span className={cn('text-[10px] leading-none', active ? 'font-semibold' : 'font-medium')}>{item.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
