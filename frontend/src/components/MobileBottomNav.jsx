import useStore from '../store/useStore'
import { LayoutDashboard, TrendingUp, Star, Brain, Newspaper } from 'lucide-react'
import { cn } from '../lib/utils'
import { sectionOf } from './nav'

// 底栏 5 项对应 5 个 section；点击进入 section 的第一个 tab
const navItems = [
  { key: 'dashboard', page: 'dashboard', label: '看板', icon: LayoutDashboard },
  { key: 'realtime', page: 'realtime', label: '行情', icon: TrendingUp },
  { key: 'my-stocks', page: 'watchlist', label: '自选', icon: Star },
  { key: 'research', page: 'stock-decision', label: '研判', icon: Brain },
  { key: 'market-news', page: 'hot-list', label: '资讯', icon: Newspaper },
]

// 悬浮玻璃胶囊底栏；选中项图标容器弹簧放大
export default function MobileBottomNav() {
  const { currentPage, setCurrentPage } = useStore()
  const active = sectionOf(currentPage).key
  return (
    <nav
      className="fixed inset-x-2 z-40 md:hidden"
      style={{ bottom: 'calc(8px + var(--safe-bottom))' }}
    >
      <div className="glass-shell flex h-14 items-stretch !rounded-full px-1">
        {navItems.map((item) => {
          const Icon = item.icon
          const on = active === item.key
          return (
            <button
              key={item.key}
              onClick={() => { if (!on) setCurrentPage(item.page) }}
              aria-current={on ? 'page' : undefined}
              className={cn('press flex flex-1 flex-col items-center justify-center gap-1 transition-colors', on ? 'text-primary-text' : 'text-fg-muted')}
            >
              <span className={cn('flex h-6 w-10 items-center justify-center rounded-full transition-all duration-500 ease-spring', on ? 'scale-110 bg-primary/15' : 'scale-100')}>
                <Icon size={16} />
              </span>
              <span className={cn('text-xs', on && 'font-semibold')}>{item.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
