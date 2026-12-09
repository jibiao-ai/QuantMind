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
  const btn = (
    <button
      onClick={onClick}
      className={cn(
        'group relative flex w-full items-center rounded-lg text-[13px] transition-colors',
        collapsed ? 'h-9 justify-center' : 'h-9 gap-2.5 px-2.5',
        active
          ? 'bg-primary/10 font-medium text-primary'
          : 'text-gray-600 hover:bg-gray-100/80 hover:text-gray-900'
      )}
    >
      <Icon size={17} strokeWidth={active ? 2.2 : 1.8} className="shrink-0" />
      {!collapsed && <span className="truncate">{item.label}</span>}
      {active && !collapsed && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-primary" />}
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
      {/* 品牌 */}
      <div className={cn('flex items-center border-b border-border/70', collapsed ? 'justify-center px-2 py-3.5' : 'gap-2.5 px-4 py-3.5')}>
        <Logo size={32} className="shrink-0 drop-shadow-sm" />
        {!collapsed && (
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-[15px] font-semibold tracking-tight text-gray-900">QuantMind</span>
              <Badge className="px-1.5 py-0 text-[9px]">v2.5</Badge>
            </div>
            <p className="text-[11px] text-gray-400">AI 量化平台</p>
          </div>
        )}
      </div>

      {/* 菜单 */}
      <nav className="flex-1 space-y-3 overflow-y-auto px-2.5 py-3">
        {groups.map((g) => {
          const items = visible(g)
          if (!items.length) return null
          return (
            <div key={g}>
              {!collapsed ? (
                <div className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-gray-400">{g}</div>
              ) : (
                <div className="mx-2 mb-1.5 h-px bg-border/70" />
              )}
              <div className="space-y-0.5">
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

      {/* 用户 */}
      <div className="border-t border-border/70 p-2.5">
        {user && (
          <div className={cn('mb-1.5 flex items-center rounded-lg', collapsed ? 'justify-center' : 'gap-2.5 px-2 py-1.5')}>
            <Avatar className="h-8 w-8">
              <AvatarFallback>{(user.display_name?.[0] || user.username?.[0] || 'U').toUpperCase()}</AvatarFallback>
            </Avatar>
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <p className="truncate text-[13px] font-medium text-gray-900">{user.display_name || user.username}</p>
                <p className="text-[11px] text-gray-400">{user.role === 'admin' ? '管理员' : '用户'}</p>
              </div>
            )}
          </div>
        )}
        <div className={cn('flex items-center gap-1', collapsed && 'flex-col')}>
          {showCollapseToggle && (
            <button
              onClick={toggleSidebar}
              title={collapsed ? '展开' : '收起'}
              className="flex h-8 flex-1 items-center justify-center rounded-lg text-gray-400 transition hover:bg-gray-100 hover:text-gray-700"
            >
              {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
            </button>
          )}
          <button
            onClick={logout}
            title="退出登录"
            className={cn(
              'flex h-8 items-center justify-center gap-1 rounded-lg text-xs text-gray-400 transition hover:bg-red-50 hover:text-red-500',
              collapsed ? 'w-8' : 'flex-1'
            )}
          >
            <LogOut size={14} />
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
          'mac-blur hidden h-full shrink-0 border-r border-border/80 transition-[width] duration-300 md:block',
          sidebarCollapsed ? 'w-[60px]' : 'w-56'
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
