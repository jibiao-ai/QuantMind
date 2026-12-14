import { lazy, Suspense } from 'react'
import useStore from '../store/useStore'
import Sidebar from './Sidebar'
import TodayPicksPopup from './TodayPicksPopup'
import ErrorBoundary from './ErrorBoundary'
import MobileBottomNav from './MobileBottomNav'
import Segmented from './ui/segmented'
import { Dots } from './ui/switch'
import { Menu } from 'lucide-react'
import Logo from './Logo'
import { sectionOf, resolvePage, pageLabel } from './nav'

// 页面按需加载：首屏只下载当前页面，切换时再取（客户端 file:// 下同样可用）
const pageMap = {
  'dashboard': lazy(() => import('../pages/DashboardPage')),
  'realtime': lazy(() => import('../pages/RealtimePage')),
  'broadcast': lazy(() => import('../pages/BroadcastPage')),
  'hotmoney-board': lazy(() => import('../pages/HotMoneyBoardPage')),
  'stock-decision': lazy(() => import('../pages/StockDecisionPage')),
  'master-judge': lazy(() => import('../pages/MasterJudgePage')),
  'watchlist': lazy(() => import('../pages/WatchlistPage')),
  'hot-list': lazy(() => import('../pages/HotListPage')),
  'ai-stock-pick': lazy(() => import('../pages/AIStockPickPage')),
  'xiaofan-select': lazy(() => import('../pages/XiaofanSelectPage')),
  'jince-compass': lazy(() => import('../pages/JinCeCompassPage')),
  'investment-news': lazy(() => import('../pages/InvestmentNewsPage')),
  'mcp-servers': lazy(() => import('../pages/MCPServersPage')),
  'client-download': lazy(() => import('../pages/ClientDownloadPage')),
  'stock-picks': lazy(() => import('../pages/StockPickPage')),
  'users': lazy(() => import('../pages/UsersPage')),
  'audit-logs': lazy(() => import('../pages/AuditLogPage')),
  'settings': lazy(() => import('../pages/SettingsPage')),
  'watch-alert-rules': lazy(() => import('../pages/watch_alert_RulesPage')), // v2.8 自选股盯盘提醒
  'ds-health': lazy(() => import('../pages/ds_health_DataSourceHealthPage')), // v2.8.0 数据源健康度
  'signal-perf': lazy(() => import('../pages/signal_perf_Page')), // v2.8 策略表现
  'daily-review': lazy(() => import('../pages/daily_review_Page')), // v2.9 每日盘后复盘
  // AI 智能体 / 策略中心 / 模型管理暂时隐藏（页面文件保留）
}

function PageFallback() {
  return (
    <div className="flex h-64 items-center justify-center text-primary">
      <Dots />
    </div>
  )
}

export default function MainLayout() {
  const { currentPage, setCurrentPage, toggleMobileMenu, user } = useStore()
  const section = sectionOf(currentPage)
  const page = resolvePage(currentPage)
  const forbidden = section.adminOnly && user?.role !== 'admin'
  const PageComponent = forbidden ? pageMap.dashboard : (pageMap[page] || pageMap.dashboard)
  const tabs = section.tabs.length > 1 && !forbidden ? section.tabs : null

  return (
    <div className="flex h-full w-full overflow-hidden">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 手机顶栏：玻璃 */}
        <header className="z-30 shrink-0 px-2 pt-2 md:hidden" style={{ paddingTop: 'calc(8px + var(--safe-top))' }}>
          <div className="glass-shell flex h-12 items-center !rounded-full px-2">
            <button
              onClick={toggleMobileMenu}
              aria-label="打开菜单"
              className="press flex size-8 shrink-0 items-center justify-center rounded-full text-fg-muted active:bg-sunken"
            >
              <Menu size={16} />
            </button>
            <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
              <Logo size={24} />
              <span className="truncate text-base font-semibold text-fg-title">{tabs ? section.label : pageLabel(page)}</span>
            </div>
            <div className="size-8 shrink-0" />
          </div>
        </header>

        {/* 合并功能的页内切换（DawnUI 弹性分段） */}
        {tabs && (
          <div className="shrink-0 px-2 pt-2 md:px-4 md:pt-4">
            <div className="flex items-center gap-3 overflow-x-auto scrollbar-hide">
              <Segmented
                size="md"
                ariaLabel={section.label}
                options={tabs.map((t) => ({ value: t.key, label: t.label, icon: t.icon }))}
                value={page}
                onChange={setCurrentPage}
                className="glass-shell !rounded-full shrink-0"
              />
              {section.desc && <span className="mobile-hidden truncate text-xs text-fg-subtle">{section.desc}</span>}
            </div>
          </div>
        )}

        {/* 页面内容 */}
        <main className="flex-1 overflow-y-auto pb-[calc(80px+var(--safe-bottom))] md:pb-2">
          <ErrorBoundary resetKey={page}>
            <Suspense fallback={<PageFallback />}>
              <div key={page} className="page-in">
                <PageComponent />
              </div>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <MobileBottomNav />
      <TodayPicksPopup />
    </div>
  )
}
