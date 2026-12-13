// 导航配置 v2.7：功能合并 —— 相近功能收拢为「一个菜单项 + 页内分段切换」
// - 每个菜单项 = 一个 section；section.tabs 里的每个 tab 仍然是独立的页面 key（旧 key 全部保留可用，
//   例如 setCurrentPage('hot-list') 会自动打开「市场资讯 → 市场热榜」），手机底栏与历史跳转无需改动。
// - 页面组件在 MainLayout 中按 key 懒加载。
import {
  LayoutDashboard, TrendingUp, Zap, Newspaper, Brain, Target, Star, Plug, Download, Megaphone,
  Users, Settings, Radio, Flame, Crown, Compass, Bookmark, Shield,
  Bell,
  Activity,
  BarChart3, // v2.8
  NotebookPen, // v2.9
} from 'lucide-react'

export const SECTIONS = [
  // ---------------- 市场总览
  { key: 'dashboard', label: '看板大屏', icon: LayoutDashboard, group: '市场总览', tabs: [{ key: 'dashboard', label: '看板大屏', icon: LayoutDashboard }] },
  { key: 'realtime', label: '实时行情', icon: TrendingUp, group: '市场总览', tabs: [{ key: 'realtime', label: '实时行情', icon: TrendingUp }] },
  {
    key: 'market-news', label: '市场资讯', icon: Newspaper, group: '市场总览', desc: '播报 · 热榜 · 资讯',
    tabs: [
      { key: 'broadcast', label: '股市播报', icon: Radio },
      { key: 'hot-list', label: '市场热榜', icon: Flame },
      { key: 'investment-news', label: '投资资讯', icon: Newspaper },
    ],
  },
  { key: 'hotmoney-board', label: '游资打板', icon: Zap, group: '市场总览', tabs: [{ key: 'hotmoney-board', label: '游资打板', icon: Zap }] },

  // ---------------- 研判智策
  {
    key: 'research', label: '个股研判', icon: Brain, group: '研判智策', desc: '买卖决策 · 大师研判',
    tabs: [
      { key: 'stock-decision', label: '买卖决策', icon: Brain },
      { key: 'master-judge', label: '大师研判', icon: Crown },
    ],
  },
  {
    key: 'quant-pick', label: '量化选股', icon: Target, group: '研判智策', desc: '隔夜套利 · 金策罗盘 · 复盘',
    tabs: [
      { key: 'ai-stock-pick', label: '隔夜套利', icon: Target },
      { key: 'jince-compass', label: '金策罗盘', icon: Compass },
      { key: 'signal-perf', label: '策略表现', icon: BarChart3 }, // v2.8
      { key: 'daily-review', label: '复盘', icon: NotebookPen }, // v2.9 每日盘后复盘
    ],
  },

  // ---------------- 我的
  {
    key: 'my-stocks', label: '小樊推荐', icon: Star, group: '我的', desc: '自选个股 · 小樊精选 · 提醒规则',
    tabs: [
      { key: 'watchlist', label: '自选个股', icon: Star },
      { key: 'xiaofan-select', label: '小樊精选', icon: Bookmark },
      { key: 'watch-alert-rules', label: '提醒规则', icon: Bell }, // v2.8 自选股盯盘提醒
    ],
  },
  {
    key: 'tools', label: '数据与客户端', icon: Plug, group: '我的', desc: 'MCP 数据源 · 客户端下载',
    tabs: [
      { key: 'mcp-servers', label: 'MCP数据源', icon: Plug },
      { key: 'client-download', label: '客户端下载', icon: Download },
      { key: 'ds-health', label: '数据源健康', icon: Activity }, // v2.8.0
    ],
  },

  // ---------------- 系统管理（管理员）
  { key: 'stock-picks', label: '今日推荐', icon: Megaphone, group: '系统管理', adminOnly: true, tabs: [{ key: 'stock-picks', label: '今日推荐', icon: Megaphone }] },
  {
    key: 'admin', label: '用户与审计', icon: Users, group: '系统管理', adminOnly: true, desc: '用户管理 · 审计日志',
    tabs: [
      { key: 'users', label: '用户管理', icon: Users },
      { key: 'audit-logs', label: '审计日志', icon: Shield },
    ],
  },
  { key: 'settings', label: '系统设置', icon: Settings, group: '系统管理', adminOnly: true, tabs: [{ key: 'settings', label: '系统设置', icon: Settings }] },
]

export const GROUPS = [...new Set(SECTIONS.map((s) => s.group))]

// 页面 key → 所属 section
export const sectionOf = (pageKey) =>
  SECTIONS.find((s) => s.key === pageKey || s.tabs.some((t) => t.key === pageKey)) || SECTIONS[0]

// 页面 key（或 section key）→ 实际页面 key
export const resolvePage = (key) => {
  const s = sectionOf(key)
  return s.tabs.some((t) => t.key === key) ? key : s.tabs[0].key
}

export const pageLabel = (key) => {
  for (const s of SECTIONS) {
    const t = s.tabs.find((x) => x.key === key)
    if (t) return t.label
  }
  return 'QuantMind'
}

// 兼容旧导出（ClientDownloadPage 等地方可能引用）
export const menuItems = SECTIONS.flatMap((s) => s.tabs.map((t) => ({ ...t, group: s.group, adminOnly: s.adminOnly })))
