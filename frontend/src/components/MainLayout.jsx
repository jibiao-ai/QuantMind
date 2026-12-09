import useStore from '../store/useStore'
import Sidebar from './Sidebar'
import TodayPicksPopup from './TodayPicksPopup'
import ErrorBoundary from './ErrorBoundary'
import MobileBottomNav from './MobileBottomNav'
import DashboardPage from '../pages/DashboardPage'
import RealtimePage from '../pages/RealtimePage'
// import ChatPage from '../pages/ChatPage'  // AI智能体已隐藏
// import StrategiesPage from '../pages/StrategiesPage'  // 策略中心已隐藏
// import SignalsPage from '../pages/SignalsPage'  // 策略信号已隐藏
// import AgentsPage from '../pages/AgentsPage'  // 智能体管理已隐藏
// import AIModelsPage from '../pages/AIModelsPage'  // AI模型管理已隐藏
import UsersPage from '../pages/UsersPage'
import AuditLogPage from '../pages/AuditLogPage'
import SettingsPage from '../pages/SettingsPage'
import WatchlistPage from '../pages/WatchlistPage'
import HotListPage from '../pages/HotListPage'
import StockPickPage from '../pages/StockPickPage'
import AIStockPickPage from '../pages/AIStockPickPage'
import BroadcastPage from '../pages/BroadcastPage'
import HotMoneyBoardPage from '../pages/HotMoneyBoardPage'
import StockDecisionPage from '../pages/StockDecisionPage'
import MasterJudgePage from '../pages/MasterJudgePage'
import XiaofanSelectPage from '../pages/XiaofanSelectPage'
import JinCeCompassPage from '../pages/JinCeCompassPage'
import InvestmentNewsPage from '../pages/InvestmentNewsPage'
import MCPServersPage from '../pages/MCPServersPage'
import ClientDownloadPage from '../pages/ClientDownloadPage'
import { Menu } from 'lucide-react'
import Logo from './Logo'

const pageMap = {
  'dashboard': DashboardPage,
  'realtime': RealtimePage,
  'broadcast': BroadcastPage,
  'hotmoney-board': HotMoneyBoardPage,
  'stock-decision': StockDecisionPage,
  'master-judge': MasterJudgePage,
  'watchlist': WatchlistPage,
  'hot-list': HotListPage,
  'ai-stock-pick': AIStockPickPage,
  'xiaofan-select': XiaofanSelectPage,
  'jince-compass': JinCeCompassPage,
  'investment-news': InvestmentNewsPage,
  'mcp-servers': MCPServersPage,
  'client-download': ClientDownloadPage,
  // === AI智能体功能已隐藏（暂时关闭） ===
  // 'smart-ask': () => <ChatPage agentType="smart_ask" />,
  // 'smart-diagnose': () => <ChatPage agentType="smart_diagnose" />,
  // 'main-flow': () => <ChatPage agentType="main_flow" />,
  // 'quant-expert': () => <ChatPage agentType="quant_expert" />,
  // === 策略中心功能已隐藏（暂时关闭） ===
  // 'strategies': StrategiesPage,
  // 'signals': SignalsPage,
  'stock-picks': StockPickPage,
  // === 智能体/AI模型管理已隐藏（暂时关闭） ===
  // 'agents': AgentsPage,
  // 'ai-models': AIModelsPage,
  'users': UsersPage,
  'audit-logs': AuditLogPage,
  'settings': SettingsPage,
}

const pageTitles = {
  'dashboard': '看板大屏',
  'realtime': '实时行情',
  'broadcast': '股市播报',
  'hotmoney-board': '游资打板',
  'stock-decision': '买卖决策',
  'master-judge': '大师研判',
  'watchlist': '自选个股',
  'hot-list': '市场热榜',
  'ai-stock-pick': '隔夜套利',
  'xiaofan-select': '小樊精选',
  'jince-compass': '金策罗盘',
  'investment-news': '投资资讯',
  'mcp-servers': 'MCP数据源',
  'client-download': '客户端下载',
  'stock-picks': '今日推荐',
  'users': '用户管理',
  'audit-logs': '审计日志',
  'settings': '系统设置',
}

export default function MainLayout() {
  const { currentPage, toggleMobileMenu } = useStore()
  const PageComponent = pageMap[currentPage] || DashboardPage

  return (
    <div className="flex h-full w-full overflow-hidden bg-background">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 手机顶栏：macOS 风格毛玻璃标题栏（适配刘海/状态栏安全区） */}
        <header
          className="mac-blur z-30 shrink-0 border-b border-border/80 md:hidden"
          style={{ paddingTop: 'var(--safe-top)' }}
        >
          <div className="flex h-11 items-center px-2">
            <button
              onClick={toggleMobileMenu}
              aria-label="打开菜单"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-600 transition active:bg-gray-100"
            >
              <Menu size={20} />
            </button>
            <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
              <Logo size={20} />
              <span className="truncate text-[15px] font-semibold tracking-tight text-gray-900">
                {pageTitles[currentPage] || 'QuantMind'}
              </span>
            </div>
            <div className="h-9 w-9 shrink-0" />
          </div>
        </header>

        {/* 页面内容 */}
        <main className="flex-1 overflow-y-auto pb-[calc(52px+var(--safe-bottom))] md:pb-0">
          <ErrorBoundary>
            <div key={currentPage} className="page-in">
              <PageComponent />
            </div>
          </ErrorBoundary>
        </main>
      </div>
      <MobileBottomNav />
      <TodayPicksPopup />
    </div>
  )
}
