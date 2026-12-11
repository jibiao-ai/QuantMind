import useStore from '../store/useStore'
import {
  LayoutDashboard, TrendingUp, Brain, Crown, Settings, Users, Shield, ChevronsLeft, ChevronsRight,
  Zap, LogOut, Star, Flame, Target, Radio, Bookmark, Compass, Newspaper, Plug, Download, Megaphone,
} from 'lucide-react'
import { cn } from '../lib/utils'
import Logo from './Logo'
import { Sheet, SheetContent, SheetTitle, SheetDescription } from './ui/sheet'
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from './ui/tooltip'
import { Avatar, AvatarFallback } from './ui/avatar'
import { Badge } from './ui/badge'
import ThemeToggle from './ThemeToggle'

export const menuItems = [
  // 市场总览
  { key: 'dashboard', label: '看板大屏', icon: LayoutDashboard, group: '市场总览' },
  { key: 'realtime', label: '实时行情', icon: TrendingUp, group: '市场总览' },
  { key: 'broadcast', label: '股市播报', icon: Radio, group: '市场总览' },
  { key: 'hotmoney-board', label: '游资打板', icon: Zap, group: '市场总览' },
  { key: 'hot-list', label: '市场热榜', icon: Flame, group: '市场总览' },
  { key: 'investment-news', label: '投资资讯', icon: Newspaper, group: '市场总览' },
  // 研判智策
  { key: 'stock-decision', label: '买卖决策', icon: Brain, group: '研判智策' },
  { key: 'master-judge', label: '大师研判', icon: Crown, group: '研判智策' },
  { key: 'ai-stock-pick', label: '隔夜套利', icon: Target, group: '研判智策' },
  { key: 'jince-compass', label: '金策罗盘', icon: Compass, group: '研判智策' },
  // 数据源
  { key: 'mcp-servers', label: 'MCP数据源', icon: Plug, group: '数据源' },
  // 客户端
  { key: 'client-download', label: '客户端下载', icon: Download, group: '客户端' },
  // 小樊推荐
  { key: 'watchlist', label: '自选个股', icon: Star, group: '小樊推荐' },
  { key: 'xiaofan-select', label: '小樊精选', icon: Bookmark, group: '小樊推荐' },
  // 系统管理
  { key: 'stock-picks', label: '今日推荐', icon: Megaphone, group: '系统管理', adminOnly: true },
  { key: 'users', label: '用户管理', icon: Users, group: '系统管理', adminOnly: true },
  { key: 'audit-logs', label: '审计日志', icon: Shield, group: '系统管理', adminOnly: true },
  { key: 'settings', label: '系统设置', icon: Settings, group: '系统管理', adminOnly: true },
]

function NavItem({ item, active, collapsed, onClick }) {
  const Icon = item.icon
  // 高 32 / 图标 16 / 图标与文字间距 8 / 左右内边距 8：同级菜单项共用同一条左对齐线，图标在 20px 行高内垂直居中
  const btn = (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-8 w-full items-center rounded-md border text-sm transition-colors',
        collapsed ? 'justify-center border-transparent' : 'gap-2 px-2',
        active
          ? 'border-primary/20 bg-accent font-medium text-accent-foreground'
          : 'border-transparent text-gray-600 hover:bg-secondary hover:text-gray-900'
      )}
    >
      <Icon size={16} className="shrink-0" />
      {!collapsed && <span className="truncate">{item.label}</span>}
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
  const groups = [...new Set(menuItems.map((i) => i.group))]
  const visible = (g) => menuItems.filter((i) => i.group === g && (!i.adminOnly || user?.role === 'admin'))

  return (
    <div className="flex h-full flex-col">
      {/* 品牌：Logo 32 + 8 间距；与菜单项共用 16px 左对齐线 */}
      <div className={cn('flex h-16 shrink-0 items-center border-b', collapsed ? 'justify-center' : 'gap-2 px-4')}>
        <Logo size={32} className="shrink-0" />
        {!collapsed && (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-base font-semibold text-gray-900">QuantMind</span>
              <Badge className="h-4 px-1 text-xs">v2.6</Badge>
            </div>
            <p className="text-xs text-gray-500">AI 量化平台</p>
          </div>
        )}
      </div>

      {/* 菜单：分组之间 16，组内项目等距 4 */}
      <nav className="flex-1 space-y-4 overflow-y-auto p-2">
        {groups.map((g) => {
          const items = visible(g)
          if (!items.length) return null
          return (
            <div key={g}>
              {!collapsed ? (
                <div className="px-2 pb-1 text-xs font-medium text-gray-500">{g}</div>
              ) : (
                <div className="mx-2 mb-2 h-px bg-border" />
              )}
              <div className="space-y-1">
                {items.map((item) => (
                  <NavItem
                    key={item.key}
                    item={item}
                    collapsed={collapsed}
                    active={currentPage === item.key}
                    onClick={() => { setCurrentPage(item.key); onNavigate?.() }}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </nav>

      {/* 用户区 */}
      <div className="shrink-0 space-y-2 border-t p-2">
        <ThemeToggle compact={collapsed} className={collapsed ? 'mx-auto !h-auto w-8 flex-col' : ''} />
        {user && (
          <div className={cn('flex items-center', collapsed ? 'justify-center' : 'gap-2 px-2')}>
            <Avatar>
              <AvatarFallback>{(user.display_name?.[0] || user.username?.[0] || 'U').toUpperCase()}</AvatarFallback>
            </Avatar>
            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-gray-900">{user.display_name || user.username}</p>
                <p className="text-xs text-gray-500">{user.role === 'admin' ? '管理员' : '用户'}</p>
              </div>
            )}
          </div>
        )}
        <div className={cn('flex items-center gap-1', collapsed && 'flex-col')}>
          {showCollapseToggle && (
            <button
              onClick={toggleSidebar}
              title={collapsed ? '展开' : '收起'}
              className="flex size-8 flex-1 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-secondary hover:text-gray-900"
            >
              {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
            </button>
          )}
          <button
            onClick={logout}
            title="退出登录"
            className={cn(
              'flex h-8 items-center justify-center gap-2 rounded-md text-xs text-gray-500 transition-colors hover:bg-red-50 hover:text-red-500',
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
      {/* 桌面侧栏 */}
      <aside
        className={cn(
          'hidden h-full shrink-0 border-r bg-card transition-[width] duration-200 md:block',
          sidebarCollapsed ? 'w-14' : 'w-56'
        )}
      >
        <SidebarBody collapsed={sidebarCollapsed} showCollapseToggle />
      </aside>

      {/* 手机抽屉（Radix Sheet：焦点管理 / ESC / 遮罩点击关闭） */}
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
