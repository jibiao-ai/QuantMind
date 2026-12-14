import axios from 'axios'

// ===== 运行环境 =====
// Web：同源 /api（nginx / vite 代理）
// 客户端（Windows/macOS Electron、Android Capacitor）：页面来自本地文件，
// API 必须指向用户在登录页填写的「服务器地址」。
export const isClientApp = () =>
  typeof window !== 'undefined' &&
  (!!window.electronAPI ||
    !!window.Capacitor?.isNativePlatform?.() ||
    window.location.protocol === 'file:')

const SERVER_KEY = 'server_url'

export const normalizeServerUrl = (raw) => {
  let v = (raw || '').trim().replace(/\/+$/, '')
  if (!v) return ''
  if (!/^https?:\/\//i.test(v)) v = 'http://' + v
  return v.replace(/\/api$/i, '')
}
// 客户端构建时可通过 VITE_DEFAULT_SERVER_URL 预置默认服务器地址（用户仍可在登录页修改）
const DEFAULT_SERVER = import.meta.env.VITE_DEFAULT_SERVER_URL || ''
export const getServerUrl = () => localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER
export const setServerUrl = (url) => localStorage.setItem(SERVER_KEY, normalizeServerUrl(url))
export const getApiBase = () => (isClientApp() ? `${getServerUrl()}/api` : '/api')

// 校验服务器地址：请求 /api/health（公开接口）
export const checkServer = async (rawUrl) => {
  const base = normalizeServerUrl(rawUrl)
  if (!base) throw new Error('请输入服务器地址')
  const res = await axios.get(`${base}/api/health`, { timeout: 8000 })
  if (res.data?.service !== 'quantmind') throw new Error('该地址不是 QuantMind 服务')
  return base
}

const api = axios.create({
  baseURL: '/api',
  timeout: 60000,
  headers: { 'Content-Type': 'application/json' }
})

api.interceptors.request.use(config => {
  // 每次请求动态取地址：客户端改了服务器地址无需重启
  config.baseURL = getApiBase()
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  res => res.data,
  err => {
    if (err.response?.status === 401 && !String(err.config?.url || '').includes('/login')) {
      localStorage.removeItem('token')
      localStorage.removeItem('user')
      if (isClientApp()) {
        window.location.hash = '#/login'
        window.location.reload()
      } else {
        window.location.href = '/login'
      }
    }
    return Promise.reject(err)
  }
)

// Auth
export const login = (username, password) => api.post('/login', { username, password })

// Dashboard
export const getDashboard = (params) => api.get('/dashboard', { params })
export const getProfile = () => api.get('/profile')

// Market
export const getMarketSentiment = (params) => api.get('/market/sentiment', { params })
export const getSectorHeat = (params) => api.get('/market/sector-heat', { params })
export const getLimitUpBoard = (params) => api.get('/market/limit-up', { params })
export const getDragonTiger = (params) => api.get('/market/dragon-tiger', { params })
export const getBoardLadder = (params) => api.get('/market/board-ladder', { params })
export const getStockQuote = (params) => api.get('/market/quote', { params })
export const getKLine = (params) => api.get('/market/kline', { params })
export const getSectorList = (params) => api.get('/market/sectors', { params })
export const getTrendChart = (params) => api.get('/market/trend', { params })
export const getTrendChart5Day = (params) => api.get('/market/trend5day', { params })
export const getChipDistribution = (params) => api.get('/market/chip', { params })
export const getStockFundFlow = (params) => api.get('/market/fund-flow', { params })
export const getConceptHeat = (params) => api.get('/market/concept-heat', { params })
export const getLimitUpDownDetails = (params) => api.get('/market/limit-details', { params })
export const getSectorFundFlow = (params) => api.get('/market/sector-fund-flow', { params })
export const getRealTimeStats = () => api.get('/market/realtime-stats')
export const getDragonTigerHotMoney = (params) => api.get('/market/dragon-tiger-hotmoney', { params })
export const getMarketHotList = (params) => api.get('/market/hot-list', { params })
export const getKLineRealtime = (params) => api.get('/market/kline-realtime', { params })
export const getGubaDiscussion = (params) => api.get('/market/guba', { params })

// Tushare-backed dashboard data (落库+历史查询+刷新)
export const getTsDragonTiger = (params) => api.get('/market/ts-dragon-tiger', { params })
export const getTsLimitUpList = (params) => api.get('/market/ts-limit-up', { params })
export const getTsLimitStats = (params) => api.get('/market/ts-limit-stats', { params })
export const getTsLimitStep = (params) => api.get('/market/ts-limit-step', { params })
export const getTsStkAuction = (params) => api.get('/market/ts-auction', { params })
export const getTsMoneyflow = (params) => api.get('/market/ts-moneyflow', { params })
export const getTsRealTimeStats = (params) => api.get('/market/ts-realtime-stats', { params })

// Watchlist
export const getWatchlist = () => api.get('/watchlist')
export const addWatchlistItem = (data) => api.post('/watchlist', data)
export const removeWatchlistItem = (code) => api.delete(`/watchlist/${code}`)
export const getWatchlistQuotes = () => api.get('/watchlist/quotes')

// Agents
export const listAgents = () => api.get('/agents')
export const getAgent = (id) => api.get(`/agents/${id}`)
export const createAgent = (data) => api.post('/agents', data)
export const updateAgent = (id, data) => api.put(`/agents/${id}`, data)
export const deleteAgent = (id) => api.delete(`/agents/${id}`)

// Skills
export const listSkills = () => api.get('/skills')
export const getAgentSkills = (id) => api.get(`/agents/${id}/skills`)
export const bindAgentSkill = (data) => api.post('/agent-skills', data)

// Conversations
export const listConversations = () => api.get('/conversations')
export const createConversation = (data) => api.post('/conversations', data)
export const deleteConversation = (id) => api.delete(`/conversations/${id}`)
export const getMessages = (id) => api.get(`/conversations/${id}/messages`)
export const sendMessage = (id, content) => api.post(`/conversations/${id}/messages`, { content })

// AI Providers
export const listAIProviders = () => api.get('/ai-providers')
export const updateAIProvider = (id, data) => api.put(`/ai-providers/${id}`, data)
export const testAIProvider = (id) => api.post(`/ai-providers/${id}/test`)
export const createAIProvider = (data) => api.post('/ai-providers', data)

// Strategies
export const getStrategyList = () => api.get('/strategies')
export const getStrategySignals = (params) => api.get('/strategy-signals', { params })

// Users
export const listUsers = () => api.get('/users')
export const createUser = (data) => api.post('/users', data)
export const updateUser = (id, data) => api.put(`/users/${id}`, data)
export const deleteUser = (id) => api.delete(`/users/${id}`)

// Audit
export const getAuditLogs = (params) => api.get('/audit-logs', { params })

// Stock Picks (今日推荐)
export const getTodayPicks = (params) => api.get('/stock-picks/today', { params })
export const listStockPicks = (params) => api.get('/stock-picks', { params })
export const createStockPick = (data) => api.post('/stock-picks', data)
export const updateStockPick = (id, data) => api.put(`/stock-picks/${id}`, data)
export const deleteStockPick = (id) => api.delete(`/stock-picks/${id}`)

// AI Stock Pick (杨永兴隔夜套利法)
export const getAIStockPicks = (params) => api.get('/market/ai-stock-picks', { params })
export const getAIStockPickBatches = (params) => api.get('/market/ai-stock-picks/batches', { params })
export const runAIStockPick = (params) => api.post('/market/ai-stock-picks/run', null, { params })
export const getAIStockPickDetail = (params) => api.get('/market/ai-stock-picks/detail', { params })
export const getAIStockPickStats = () => api.get('/market/ai-stock-picks/stats')

// System Settings
export const getSystemSettings = () => api.get('/settings')
export const updateSystemSettings = (data) => api.put('/settings', data)

// 股市播报 & 财务播报
export const getBroadcastMarket = (params) => api.get('/market/broadcast', { params })
export const getBroadcastFinance = (params) => api.get('/market/broadcast-finance', { params })
export const getBroadcastSearch = (params) => api.get('/market/broadcast-search', { params })

// 看板大屏 - 大盘速览
export const getDashboardOverview = (params) => api.get('/market/dashboard-overview', { params })

// 游资打板
export const getHotMoneyBoard = (params) => api.get('/market/hotmoney-board', { params })
export const getHotMoneyDetail = (params) => api.get('/market/hotmoney-detail', { params })
export const getHotMoneyDates = (params) => api.get('/market/hotmoney-dates', { params })
export const hotMoneyBackfill = (params) => api.post('/market/hotmoney-backfill', null, { params })

// AI买卖决策
export const analyzeStock = (data) => api.post('/decision/analyze', data)
export const masterJudgeAnalyze = (data) => api.post('/decision/master-judge', data)
export const getDecisionHistory = (params) => api.get('/decision/history', { params })
export const getMarketReview = (params) => api.get('/decision/market-review', { params })
export const runMarketReview = () => api.post('/decision/market-review')
export const getPushConfigs = () => api.get('/decision/push-configs')
export const updatePushConfig = (channel, data) => api.put(`/decision/push-configs/${channel}`, data)
export const testPushNotification = (channel) => api.post(`/decision/push-test/${channel}`)
export const getStockNews = (params) => api.get('/decision/news', { params })

// 小樊精选 (Xiaofan Select)
export const getXiaofanCategories = () => api.get('/xiaofan/categories')
export const createXiaofanCategory = (data) => api.post('/xiaofan/categories', data)
export const updateXiaofanCategory = (id, data) => api.put(`/xiaofan/categories/${id}`, data)
export const deleteXiaofanCategory = (id) => api.delete(`/xiaofan/categories/${id}`)
export const getXiaofanCategoryStocks = (id) => api.get(`/xiaofan/categories/${id}/stocks`)
export const addXiaofanStock = (id, data) => api.post(`/xiaofan/categories/${id}/stocks`, data)
export const batchAddXiaofanStocks = (id, data) => api.post(`/xiaofan/categories/${id}/stocks/batch`, data)
export const removeXiaofanStock = (stockId) => api.delete(`/xiaofan/stocks/${stockId}`)

// 数据服务 (Data Service - mootdx/tencent/akshare/cninfo/eastmoney)
export const getDataQuote = (params) => api.get('/data/quote', { params })
export const getDataKline = (params) => api.get('/data/kline', { params })
export const getDataMinute = (params) => api.get('/data/minute', { params })
export const getDataResearch = (params) => api.get('/data/research', { params })
export const getDataNews = (params) => api.get('/data/news', { params })
export const getDataGuba = (params) => api.get('/data/guba', { params })
export const getDataF10 = (params) => api.get('/data/f10', { params })
export const getDataAnnounce = (params) => api.get('/data/announce', { params })
export const validateStockCode = (params) => api.get('/data/validate-stock', { params })

// 金策罗盘 (Jin Ce Compass)
export const getCompassStrategies = () => api.get('/compass/strategies')
export const runCompassAnalysis = (data) => api.post('/compass/analyze', data)
export const getCompassHistory = (params) => api.get('/compass/history', { params })
export const getCompassKline = (params) => api.get('/compass/kline', { params })
export const runCompassEvolution = (data) => api.post('/compass/evolve', data)

// 投资资讯 (Investment News)
export const getInvestmentNews = (params) => api.get('/news/investment', { params })
export const getInvestmentHighlights = (params) => api.get('/news/investment/highlights', { params })
export const getNewsDates = () => api.get('/news/investment/dates')
export const refreshInvestmentNews = () => api.post('/news/investment/refresh')

// MCP 数据源 (akshare-one-mcp 等开源社区 MCP 服务)
export const listMCPServers = () => api.get('/mcp/servers')
export const createMCPServer = (data) => api.post('/mcp/servers', data)
export const updateMCPServer = (id, data) => api.put(`/mcp/servers/${id}`, data)
export const deleteMCPServer = (id) => api.delete(`/mcp/servers/${id}`)
export const testMCPServer = (id) => api.post(`/mcp/servers/${id}/test`)
export const listMCPTools = (id) => api.get(`/mcp/servers/${id}/tools`)
export const callMCPTool = (id, data) => api.post(`/mcp/servers/${id}/call`, data, { timeout: 120000 })
export const getMCPRealtime = (params) => api.get('/mcp/market/realtime', { params })
export const getMCPHist = (params) => api.get('/mcp/market/hist', { params })
export const getMCPNews = (params) => api.get('/mcp/market/news', { params })
export const getMCPValuation = (params) => api.get('/mcp/market/valuation', { params })
export const getMCPFinancial = (params) => api.get('/mcp/market/financial', { params })

// v2.8 自选股盯盘提醒
export const getWatchAlertMeta = () => api.get('/watch-alerts/meta')
export const listWatchAlertRules = (params) => api.get('/watch-alerts/rules', { params })
export const createWatchAlertRule = (data) => api.post('/watch-alerts/rules', data)
export const updateWatchAlertRule = (id, data) => api.put(`/watch-alerts/rules/${id}`, data)
export const deleteWatchAlertRule = (id) => api.delete(`/watch-alerts/rules/${id}`)
export const listWatchAlertNotifications = (params) => api.get('/watch-alerts/notifications', { params })
export const readWatchAlertNotifications = (ids) => api.post('/watch-alerts/notifications/read', { ids: ids || [] })
export const runWatchAlertScan = () => api.post('/watch-alerts/scan')
// v2.8 策略表现（信号跟踪与胜率统计）
export const getSignalPerfSummary = (params) => api.get('/signal-perf/summary', { params })
export const getSignalPerfSignals = (params) => api.get('/signal-perf/signals', { params })
export const exportSignalPerfCSV = (params) => api.get('/signal-perf/export', { params, responseType: 'blob', timeout: 120000 })
export const runSignalPerfBackfill = () => api.post('/signal-perf/backfill')
// v2.9 每日盘后复盘
export const getDailyReviewList = (params) => api.get('/daily-review/list', { params })
export const getDailyReviewDetail = (date) => api.get('/daily-review/detail', { params: { date } })
export const exportDailyReviewMarkdown = (date) => api.get('/daily-review/export', { params: { date }, responseType: 'blob', timeout: 60000 })
export const runDailyReview = (date) => api.post('/daily-review/generate', date ? { date } : {}, { timeout: 180000 })

export default api
