import useStore from '../store/useStore'
import { ChevronsLeft, ChevronsRight, LogOut } from 'lucide-react'
import { cn } from '../lib/utils'
import Logo from './Logo'
import { Sheet, SheetContent, SheetTitle, SheetDescription } from './ui/sheet'
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from './ui/tooltip'
import { Avatar, AvatarFallback } from './ui/avatar'
import ThemeToggle from './ThemeToggle'
import BrandPicker from './BrandPicker'
import { SECTIONS, GROUPS, sectionOf } from './nav'

export const APP_VERSION = '2.7'

function NavItem({ item, active, collapsed, onClick }) {
  const Icon = item.icon
  const btn = (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'press group relative flex h-9 w-full items-center rounded-full text-sm transition-colors',
        collapsed ? 'justify-center' : 'gap-3 px-3',
        active
          ? 'bg-primary/10 font-medium text-primary-text'
          : 'text-fg-muted hover:bg-sunken hover:text-foreground'
      )}
    >
      {/* 选中指示条：弹簧伸缩 */}
      <span
        aria-hidden
        className={cn(
          'absolute left-0 top-1/2 h-4 w-1 -translate-y-1/2 rounded-full bg-primary transition-transform duration-500 ease-spring',
          active ? 'scale-y-100' : 'scale-y-0'
        )}
      />
      <Icon size={16} className="shrink-0" />
      {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>}
      {!collapsed && item.tabs.length > 1 && (
        <span className={cn('text-xs tabular-nums', active ? 'text-primary-text/70' : 'text-fg-subtle')}>{item.tabs.length}</span>
      )}
    </button>
  )
  if (!collapsed) return btn
  return (
    <Tooltip delayDuration={100}>
      <TooltipTrigger asChild>{btn}</TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  )
}

function SidebarBody({ collapsed, onNavigate, showCollapseToggle }) {
  const { currentPage, setCurrentPage, toggleSidebar, user, logout } = useStore()
  const activeSection = sectionOf(currentPage).key
  const visible = (g) => SECTIONS.filter((s) => s.group === g && (!s.adminOnly || user?.role === 'admin'))

  return (
    <div className="flex h-full flex-col">
      {/* 品牌 */}
      <div className={cn('flex h-16 shrink-0 items-center', collapsed ? 'justify-center' : 'gap-3 px-4')}>
        <Logo size={32} className="shrink-0" />
        {!collapsed && (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-base font-semibold text-fg-title">QuantMind</span>
              <span className="rounded-full bg-primary/10 px-2 text-xs font-medium leading-5 text-primary-text">v{APP_VERSION}</span>
            </div>
            <p className="text-xs text-fg-subtle">AI 量化平台</p>
          </div>
        )}
      </div>

      {/* 菜单 */}
      <nav className="flex-1 space-y-4 overflow-y-auto px-2 py-2 scrollbar-hide">
        {GROUPS.map((g) => {
          const items = visible(g)
          if (!items.length) return null
          return (
            <div key={g}>
              {!collapsed ? (
                <div className="px-3 pb-1 text-xs font-medium text-fg-subtle">{g}</div>
              ) : (
                <div className="mx-3 mb-2 h-px" style={{ background: 'var(--g-line)' }} />
              )}
              <div className="space-y-1">
                {items.map((item) => (
                  <NavItem
                    key={item.key}
                    item={item}
                    collapsed={collapsed}
                    active={activeSection === item.key}
                    onClick={() => { if (activeSection !== item.key) setCurrentPage(item.tabs[0].key); onNavigate?.() }}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </nav>

      {/* 用户区 */}
      <div className="shrink-0 space-y-2 p-2" style={{ borderTop: '1px solid var(--g-line)' }}>
        <ThemeToggle compact={collapsed} />
        {!collapsed && <BrandPicker />}
        {user && (
          <div className={cn('flex items-center', collapsed ? 'justify-center' : 'gap-2 px-2')}>
            <Avatar>
              <AvatarFallback>{(user.display_name?.[0] || user.username?.[0] || 'U').toUpperCase()}</AvatarFallback>
            </Avatar>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-fg-title">{user.display_name || user.username}</p>
                <p className="text-xs text-fg-subtle">{user.role === 'admin' ? '管理员' : '用户'}</p>
              </div>
            )}
          </div>
        )}
        <div className={cn('flex items-center gap-1', collapsed && 'flex-col')}>
          {showCollapseToggle && (
            <button
              onClick={toggleSidebar}
              title={collapsed ? '展开' : '收起'}
              aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
              className="press flex size-8 flex-1 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-sunken hover:text-foreground"
            >
              {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
            </button>
          )}
          <button
            onClick={logout}
            title="退出登录"
            className={cn(
              'press flex h-8 items-center justify-center gap-2 rounded-full text-xs text-fg-muted transition-colors hover:bg-danger/10 hover:text-danger-text',
              collapsed ? 'w-8' : 'flex-1'
            )}
          >
            <LogOut size={16} />
            {!collapsed && '退出'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function Sidebar() {
  const { sidebarCollapsed, mobileMenuOpen, setMobileMenuOpen } = useStore()
  return (
    <TooltipProvider>
      {/* 桌面侧栏：浮动玻璃外壳（与页面四周留 8px） */}
      <aside
        className={cn(
          'glass-shell my-2 ml-2 hidden shrink-0 transition-[width] duration-300 ease-out md:block',
          sidebarCollapsed ? 'w-16' : 'w-60'
        )}
        style={{ height: 'calc(100% - 16px)' }}
      >
        <SidebarBody collapsed={sidebarCollapsed} showCollapseToggle />
      </aside>

      {/* 手机抽屉 */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="left" className="p-0 md:hidden" style={{ paddingTop: 'var(--safe-top)' }}>
          <SheetTitle className="sr-only">导航菜单</SheetTitle>
          <SheetDescription className="sr-only">QuantMind 功能导航</SheetDescription>
          <SidebarBody collapsed={false} onNavigate={() => setMobileMenuOpen(false)} />
        </SheetContent>
      </Sheet>
    </TooltipProvider>
  )
}
