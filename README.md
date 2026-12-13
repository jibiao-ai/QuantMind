<p align="center">
  <img src="frontend/public/logo.svg" width="80" height="80" alt="QuantMind Logo" />
</p>

<h1 align="center">QuantMind</h1>

<p align="center">
  <strong>A股 AI 量化交易平台</strong><br/>
  <sub>基于 Hermes Agent 架构 · 多源实时行情 · 9 套量化策略 · 全栈一键部署</sub>
</p>

<p align="center">
  <a href="https://go.dev"><img src="https://img.shields.io/badge/Go-1.22-00ADD8?style=for-the-badge&logo=go&logoColor=white" alt="Go"></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React"></a>
  <a href="https://www.mysql.com"><img src="https://img.shields.io/badge/MySQL-8.0-4479A1?style=for-the-badge&logo=mysql&logoColor=white" alt="MySQL"></a>
  <a href="https://www.rabbitmq.com"><img src="https://img.shields.io/badge/RabbitMQ-3.13-FF6600?style=for-the-badge&logo=rabbitmq&logoColor=white" alt="RabbitMQ"></a>
  <a href="https://www.docker.com"><img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker"></a>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#功能架构">功能架构</a> ·
  <a href="#页面预览">页面预览</a> ·
  <a href="#api-接口文档">API 文档</a> ·
  <a href="#部署运维">部署运维</a> ·
  <a href="LICENSE">MIT License</a>
</p>

---

## 项目简介

**QuantMind** 是一套面向中国 A 股市场的全栈 AI 量化交易平台，专为个人量化交易者和小团队设计。平台集成了 **6 大行情数据源**、**9 套量化策略**、**4 个 AI 智能体**，以及 **20+ 现代化前端页面** —— 全部通过一条 `docker-compose up` 命令即可完成部署。

### 核心亮点

| 特性 | 说明 |
|------|------|
| **多源行情引擎** | Tushare / 东方财富 / 新浪 / 腾讯 / AkShare / BaoStock，自动回退保障数据可用性 |
| **AI 智能体** | 4 个基于 Hermes Agent 协议的专业智能体，支持 16 项技能和工具调用 |
| **量化策略** | 9 套循证策略，含完整评分体系和阈值规则，附数据来源文档 |
| **隔夜套利** | 8 步自动化筛选流程，72% 目标胜率，每日实时数据驱动 |
| **全屏看板** | 10 组件数据大屏，支持 7 日历史导航，板块热力 / 涨停 / 龙虎榜 / 情绪一览 |
| **零代码配置** | 所有参数（策略阈值、AI 模型、Tushare Token）均通过 UI 配置 |
| **一键部署** | Docker Compose 编排 5 个服务，单命令生产级部署 |

### 设计原则

```
1. UI 驱动配置 —— 无需手动修改后端代码
2. 数据真实性 —— 每一个指标、标签、阈值均来源于外部真实数据
3. 循证策略 —— 策略阈值基于已论证的技术分析标准
4. AI 可溯源 —— 智能体回答必须引用具体数据来源和分析体系
5. 多源冗余 —— Tushare → 东方财富 → 缓存 → 历史，确保任何情况下不返回空数据
```

---

## 功能架构

### 功能架构总览

> 六大功能模块覆盖行情数据、AI 智能体、量化策略、交易工具和平台管理全链路。

<p align="center">
  <img src="docs/architecture-diagram.png" width="100%" alt="QuantMind 功能架构图" />
</p>

### 技术架构流程图

> 请求从浏览器出发，经 Nginx 网关 → Go 服务层 → 数据持久化 → 外部数据源，五层清晰架构。

<p align="center">
  <img src="docs/tech-flow-diagram.png" width="100%" alt="QuantMind 技术架构流程图" />
</p>

### 数据流向优先级

```
┌─────────────────────────────────────────────────────────────────────────┐
│  Tushare daily (全量快照)                                                │
│      ↓ 失败回退                                                         │
│  东方财富 push2 API (实时推送)                                           │
│      ↓ 失败回退                                                         │
│  数据库缓存 (历史持久化)                                                  │
│      ↓ 失败回退                                                         │
│  BaoStock / AkShare (补充数据)                                          │
│      ↓ 最终兜底                                                         │
│  默认值 (确保不返回零值)                                                  │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 功能模块详解

### 1. 行情看板大屏

全屏数据看板，支持 **7 日历史** 记录和逐日导航：

| 组件 | 说明 | 数据源 |
|------|------|--------|
| 板块热力图 | 板块涨跌幅色块，颜色越深涨跌越大 | 东方财富 / Tushare |
| 涨停板 | 封板强度分级（S/A/B/C）、涨停原因标注 | 东方财富 ZTPool |
| 连板天梯 | 多日连续涨停可视化梯度 | 涨停复盘 |
| 炸板监控 | 封板失败个股追踪 | 东方财富 ZBPool |
| 龙虎榜 | 机构/游资买卖净额数据 | 东方财富 datacenter |
| 情绪温度计 | 0–100 市场情绪实时评分 | 多维计算 |
| 资金流向 | 板块净流入柱状图 | Tushare moneyflow |
| 成交额趋势 | 近 5 日全市场成交额走势 | Tushare index_daily |
| 涨跌分布 | 上涨/下跌/平盘比例分布图 | Tushare daily |
| 大盘指数 | 上证/深证/创业板实时行情 | 多源聚合 |

### 2. 游资打板

专业游资跟踪分析页面，日历视图 + 排行 + 个股详情：

| 模块 | 说明 |
|------|------|
| 月历网格 | 交易日高亮，支持前后翻页追溯历史 |
| 游资排行 | 左侧 50% 展示游资实力排行及买卖详情 |
| 个股信息 | 右侧 50% 展示选中个股的详细信息面板 |
| 买卖比例条 | 可视化展示游资买入/卖出金额占比 |
| 默认选中 | 数据加载后自动选中排名第一的游资及其首只个股 |

### 3. 隔夜套利（AI 选股）

自动化 8 步筛选流程，支持实时数据驱动：

| 步骤 | 筛选条件 | 说明 |
|------|----------|------|
| 1 | 主板股票 | 仅保留 60xxxx / 00xxxx 代码 |
| 2 | 排除 ST | 移除 ST / *ST 股票 |
| 3 | 涨幅 3%–5% | 非涨停，但有明确上涨动能 |
| 4 | 量比 > 1 | 成交量大于近期平均 |
| 5 | 换手率 5%–10% | 活跃但不过度投机 |
| 6 | 总市值 50–200 亿 | 中盘弹性股 |
| 7 | 近 20 日有涨停 | 证明有资金关注 |
| 8 | 综合评分 | 加权打分排序 |

> 目标胜率 **72%**，每页展示 **5 只**，评分 ≥ 80 以红色高亮。

### 4. 买卖决策

多维度 AI 辅助买卖决策系统：

- K 线图（日 K / 周 K / 月 K）
- 筹码峰分布图（Canvas 绘制）
- 资金流向分析
- 股吧舆情监控
- AI 综合建议

### 5. 自选个股

个性化股票关注列表：

- 添加 / 删除自选股
- K 线 + 筹码峰 + 资金流 + 股吧讨论一体化面板
- 支持批量管理和确认删除

### 6. AI 智能体（Hermes Agent 协议）

| 智能体 | 标识 | 数据来源 | 能力 |
|--------|------|----------|------|
| 智能问股 | `smart_ask` | BaoStock / 东方财富 / 新浪 | 股票查询、技术指标、资金流向 |
| 智能诊股 | `smart_diagnose` | 多维数据 | 投资价值评估、买卖时机判断 |
| 主力分析 | `main_flow` | 妙想 API | 机构持仓、筹码分布 |
| 量化专家 | `quant_expert` | BaoStock / 东方财富 | 市场机会、风险预警、板块轮动 |

**Hermes Agent 核心协议：**

| 能力 | 说明 |
|------|------|
| 自我进化 | 每次交互后自动总结经验，持续优化 |
| 持久记忆 | 跨会话上下文保持，记住用户偏好 |
| 工具调用 | 通过 `<tool_call>` 标签调用外部工具 |
| 技能系统 | 每个智能体最多绑定 **16 个技能** |

**16 项预注册技能：** 行情数据查询、K 线分析、板块热力分析、涨停板分析、龙虎榜解读、情绪评分、资金流向追踪、个股诊断、策略信号生成、风险评估、机会扫描、趋势分析、概念追踪、集合竞价分析、组合优化、报告生成

### 7. 量化策略中心

九套策略，每套均有完整评分体系和循证阈值：

| # | 策略 | 评分体系 | 核心阈值 |
|---|------|----------|----------|
| 1 | **龙头打板** | 11 因子 / 满分 130 | ≥ 90 强买；封单强度 S 级 |
| 2 | **强势回封** | 11 因子 / 满分 180 | 龙虎榜净买 > 5000 万加分 |
| 3 | **趋势核心** | 趋势池 + 买点判定 | MA20/MA60 双升，持有 3 天+ |
| 4 | **事件爆发** | 7 步循环 + 4 级供应链 | 政策发布 → 验证 → 入场 |
| 5 | **概念龙头** | 5 阶段生命周期 | 发酵期买入 + 板块共振 |
| 6 | **竞价精选** | 黄金公式 | 开盘涨 3–5%、竞价量 8–12%、挂买比 > 60% |
| 7 | **抱团接力** | 5 步漏斗 + 8 因子 | 缩量至板日 50% → 反转 |
| 8 | **盘前筛选** | 9 策略复合 | 综合评分 > 80 进入候选池 |
| 9 | **微隔夜** | 2 级过滤 + 情绪门控 | 情绪 > 50 开仓 / < 30 平仓，目标胜率 72% |

### 8. 平台管理

| 功能 | 说明 |
|------|------|
| AI 模型管理 | 12 家供应商页面化配置（OpenAI / DeepSeek / 通义 / 智谱 / Kimi 等） |
| 用户管理 | 创建、编辑、删除用户，Admin / User 双角色 |
| 审计日志 | 全链路审计追踪：登录、智能体调用、数据访问、策略执行、管理操作 |
| 系统设置 | Tushare Token、通知配置、主题设置 |

---

## 页面预览

### 登录页

> 紫色品牌主题，支持密码显隐切换，底部展示数据源标识。

<p align="center">
  <img src="docs/screenshot-login.png" width="80%" alt="QuantMind 登录页" />
</p>

### 导航菜单

平台共包含 **20+ 页面**，按功能分组如下：

```
市场总览
├── 看板大屏        ← 10 组件全屏数据看板
├── 实时行情        ← 4 通道实时报价
├── 股市播报        ← 盘中实时播报
├── 游资打板        ← 日历 + 排行 + 个股
├── 买卖决策        ← K线 + 筹码 + 资金 + AI建议
├── 自选个股        ← 自选列表管理
├── 市场热榜        ← 热门排行追踪
└── 隔夜套利        ← 8步AI筛选

系统管理
├── 今日推荐        ← 精选个股推送 (管理员)
├── 用户管理        ← RBAC 权限管理
├── 审计日志        ← 全链路操作追踪
└── 系统设置        ← Token + 通知配置 (管理员)
```

---

## 技术栈

### 后端

| 技术 | 版本 | 用途 |
|------|------|------|
| **Go** | 1.22 | 服务端语言 |
| **Gin** | 1.10 | 高性能 HTTP 框架 |
| **GORM** | 1.25 | ORM（MySQL + SQLite 双驱动） |
| **MySQL** | 8.0 | 生产环境主存储（17 张表） |
| **SQLite** | - | 开发环境零配置启动 |
| **RabbitMQ** | 3.13 | 消息队列（4 队列异步调度） |
| **golang-jwt** | 5.x | JWT 身份认证 |
| **bcrypt** | - | 密码安全加密 |
| **Logrus** | 1.9 | 结构化日志 |

### 前端

| 技术 | 版本 | 用途 |
|------|------|------|
| **React** | 18.3 | UI 框架 |
| **Vite** | 5.4 | 极速构建工具（HMR） |
| **Tailwind CSS** | 3.4 | 原子化 CSS |
| **Zustand** | 4.5 | 轻量状态管理 |
| **Recharts** | 2.12 | 图表（面积图、柱状图、饼图、折线图） |
| **React Router** | 6.26 | SPA 客户端路由 |
| **Axios** | 1.7 | HTTP 客户端（Bearer Token） |
| **Lucide React** | 0.436 | 图标库 |
| **react-hot-toast** | 2.4 | 通知提示 |
| **react-markdown** | - | AI 对话 Markdown 渲染 |

### 基础设施

| 技术 | 用途 |
|------|------|
| **Docker** | 多阶段构建容器化 |
| **Docker Compose** | 5 服务编排（MySQL / RabbitMQ / Backend / AkShare / Frontend） |
| **Nginx** | 反向代理 + SPA 路由回退 |
| **AkShare Service** | Python 微服务（涨停复盘数据） |

---

## 快速开始

### 前置要求

- **Docker + Docker Compose v2**（推荐），或
- **Go 1.22+** 和 **Node.js 18+**（开发模式）

### 方式一：Docker Compose 一键部署（推荐）

```bash
# 1. 克隆仓库
git clone https://github.com/jibiao-ai/QuantMind.git
cd QuantMind/

# 2. 复制并编辑环境变量
cp .env.example .env
# 编辑 .env —— 至少设置 AI_API_KEY 和 TUSHARE_TOKEN

# 3. 启动所有服务（5 个容器）
docker-compose up -d

# 4. 查看服务状态
docker-compose ps

# 5. 浏览器访问
open http://localhost
```

> **国内加速**：后端 Dockerfile 已内置 `GOPROXY=https://goproxy.cn,direct`，前端使用 npm 镜像。

### 方式二：开发模式（无需 Docker）

```bash
# 终端 1 —— 后端（使用 SQLite，零配置启动）
cd backend
export DB_DRIVER=sqlite
go run ./cmd/server
# API 运行于 http://localhost:8080

# 终端 2 —— 前端（Vite 开发服务器，支持 HMR）
cd frontend
npm install
npm run dev
# UI 运行于 http://localhost:3000（自动代理 /api → :8080）
```

### 默认登录凭据

| 字段 | 值 |
|------|-----|
| 用户名 | `admin` |
| 密码 | `Admin@2026!` |
| 角色 | 管理员（完整权限） |

### 服务端口一览

| 服务 | 端口 | 协议 | 说明 |
|------|------|------|------|
| Frontend | **80** | HTTP | Web 界面（Nginx 托管） |
| Backend | **8080** | HTTP | RESTful API（Gin） |
| AkShare | **9090** | HTTP | Python 微服务 |
| MySQL | **3306** | TCP | 关系型数据库 |
| RabbitMQ | **5672** | AMQP | 消息队列 |
| RabbitMQ UI | **15672** | HTTP | 管理控制台（guest/guest） |

---

## 项目结构

```
astock/
├── backend/                              # Go 后端服务
│   ├── cmd/server/main.go               # 入口 · 路由注册 · 定时任务
│   ├── internal/
│   │   ├── config/config.go             # 环境变量配置加载
│   │   ├── handler/
│   │   │   ├── handlers.go              # 30+ API 处理器
│   │   │   ├── dashboard_overview.go    # 看板大屏多源聚合
│   │   │   ├── aistockpick.go           # 隔夜套利 8 步筛选
│   │   │   ├── stock_decision.go        # 买卖决策
│   │   │   ├── eastmoney.go             # 东方财富 API 集成
│   │   │   ├── tushare.go               # Tushare 基础接口
│   │   │   ├── tushare_dashboard.go     # Tushare 看板数据
│   │   │   ├── tushare_hotmoney.go      # 游资打板数据
│   │   │   ├── tushare_broadcast.go     # 播报数据
│   │   │   └── marketfetch.go           # 行情抓取 + 数据播种
│   │   ├── agent/                       # Hermes Agent 核心
│   │   ├── service/                     # 业务逻辑层
│   │   ├── strategy/                    # 策略引擎
│   │   ├── market/                      # 行情数据抽象
│   │   ├── middleware/auth.go           # JWT / RBAC / 审计中间件
│   │   ├── model/models.go             # GORM 模型（17 张表）
│   │   ├── mq/rabbitmq.go              # RabbitMQ 客户端（4 队列）
│   │   └── repository/db.go            # 数据库初始化 + 种子数据
│   ├── pkg/
│   │   ├── logger/logger.go            # Logrus 结构化日志
│   │   └── response/response.go        # 统一 API 响应封装
│   ├── akshare_service/                 # AkShare Python 微服务
│   │   ├── main.py                     # Flask / FastAPI 服务
│   │   ├── requirements.txt            # Python 依赖
│   │   └── Dockerfile                  # Python 容器构建
│   ├── Dockerfile                       # Go 多阶段构建（含 GOPROXY）
│   ├── go.mod / go.sum                  # Go 依赖管理
│   └── quantmind.db                     # SQLite 开发数据库
│
├── frontend/                             # React 前端应用
│   ├── public/
│   │   ├── logo.svg                     # 品牌 Logo
│   │   └── favicon.svg                  # 浏览器图标
│   ├── src/
│   │   ├── components/
│   │   │   ├── MainLayout.jsx           # 应用外壳（侧边栏 + 内容区）
│   │   │   ├── Sidebar.jsx              # 导航侧边栏（分组折叠）
│   │   │   ├── ErrorBoundary.jsx        # 全局错误边界
│   │   │   └── TodayPicksPopup.jsx      # 今日推荐弹窗
│   │   ├── pages/                       # 20+ 页面组件
│   │   │   ├── LoginPage.jsx            # 登录页
│   │   │   ├── DashboardPage.jsx        # 看板大屏（60KB · 10 组件）
│   │   │   ├── HotMoneyBoardPage.jsx    # 游资打板
│   │   │   ├── StockDecisionPage.jsx    # 买卖决策
│   │   │   ├── WatchlistPage.jsx        # 自选个股
│   │   │   ├── AIStockPickPage.jsx      # 隔夜套利
│   │   │   ├── BroadcastPage.jsx        # 股市播报
│   │   │   ├── RealtimePage.jsx         # 实时行情
│   │   │   ├── HotListPage.jsx          # 市场热榜
│   │   │   ├── ChatPage.jsx             # AI 对话（Markdown）
│   │   │   ├── StrategiesPage.jsx       # 策略中心
│   │   │   ├── SignalsPage.jsx          # 策略信号
│   │   │   ├── StockPickPage.jsx        # 今日推荐
│   │   │   ├── AgentsPage.jsx           # 智能体管理
│   │   │   ├── AIModelsPage.jsx         # AI 模型管理
│   │   │   ├── SettingsPage.jsx         # 系统设置
│   │   │   ├── UsersPage.jsx            # 用户管理
│   │   │   └── AuditLogPage.jsx         # 审计日志
│   │   ├── services/api.js              # Axios API 客户端
│   │   ├── store/useStore.js            # Zustand 全局状态
│   │   └── styles/index.css             # 全局样式 + CSS 变量
│   ├── Dockerfile                       # 多阶段构建（Node → Nginx）
│   ├── nginx.conf                       # 反向代理 + SPA 回退
│   ├── vite.config.js                   # 开发代理配置
│   ├── tailwind.config.js               # 品牌色板定义
│   └── package.json                     # 前端依赖
│
├── docs/                                 # 文档与架构图
│   ├── architecture-diagram.html        # 功能架构图（可渲染）
│   ├── architecture-diagram.png         # 功能架构图（PNG）
│   ├── tech-flow-diagram.html           # 技术架构流程图（可渲染）
│   ├── tech-flow-diagram.png            # 技术架构流程图（PNG）
│   └── screenshot-login.png             # 登录页截图
│
├── docker-compose.yml                    # 5 服务编排定义
├── .env.example                          # 环境变量模板
├── LICENSE                               # MIT 许可证
└── README.md                             # 本文档
```

---

## 行情数据源

QuantMind 集成 6 大渠道 A 股行情数据，多源冗余保障数据可用性：

### Tushare Pro（主数据源）

| 接口 | 数据内容 | 频率 | 状态 |
|------|----------|------|------|
| `daily` | 5,460 只股票日行情 | 每日 | 可用 |
| `daily_basic` | 总市值 / 流通市值 / 换手率 | 每日 | 可用 |
| `index_daily` | 沪深成交额（千元单位） | 每日 | 可用 |
| `stk_limit` | 7,574 只股票涨跌停价 | 每日 | 可用 |
| `moneyflow` | 5,151 只股票资金流向 | 每日 | 可用 |
| `moneyflow_ind_ths` | 90 个行业板块热力 | 每日 | 可用 |
| `moneyflow_hsgt` | 沪深港通资金（万元） | 每日 | 可用 |
| `concept` | 879 个概念板块 | 按需 | 可用 |
| `trade_cal` | 交易日历 | 按需 | 可用 |

### 东方财富（实时回退源）

| 数据 | 接口 |
|------|------|
| 板块热力 | `push2.eastmoney.com` |
| 涨停池 | `push2ex.eastmoney.com/getTopicZTPool` |
| 跌停池 | `push2ex.eastmoney.com/getTopicDTPool` |
| 炸板池 | `push2ex.eastmoney.com/getTopicZBPool` |
| 龙虎榜 | `datacenter-web.eastmoney.com` |
| 全市场成交 | `push2.eastmoney.com (f6)` |

### 其他数据源

| 来源 | 地址 | 数据 |
|------|------|------|
| 新浪财经 | `hq.sinajs.cn` | 实时报价、历史 K 线 |
| 腾讯财经 | `qt.gtimg.cn` | 备用行情源、板块数据 |
| AkShare | Python 微服务 | 涨停复盘、筛选数据 |
| BaoStock | `baostock.com` | 历史回测数据 |

### 单位换算参考

> **v2.1 重要修复** —— Tushare 成交额单位为千元：

| 原始 | 目标 | 公式 |
|------|------|------|
| 千元 → 万亿 | ÷ 1e9 |
| 千元 → 亿 | ÷ 1e5 |
| 元 → 亿 | ÷ 1e8 |
| 万亿 → 亿 | × 10000 |

---

## MCP 数据源（开源社区）

平台内置 MCP（Model Context Protocol）客户端，以 **Streamable HTTP** 接入开源社区的 A 股行情 MCP 服务。侧边栏「数据源 → MCP数据源」可管理服务、浏览工具、在调试台直接调用。

| 服务 | 仓库 | 状态 | 说明 |
|------|------|------|------|
| **akshare-one-mcp** | [zwldarren/akshare-one-mcp](https://github.com/zwldarren/akshare-one-mcp) | **默认内置并启用** | 免 Token。历史K线、实时行情、新闻、财报、估值、30+ 技术指标。已实测 10 个工具可用 |
| china-stock-mcp | [xinkuang/china-stock-mcp](https://github.com/xinkuang/china-stock-mcp) | 可选 | 基于 akshare-one，A/B/H 股。`docker compose --profile extra up -d china-stock-mcp` |
| tushare-mcp-server | [erwanjun/tushare-mcp-server](https://github.com/erwanjun/tushare-mcp-server) | 需自行桥接 | 该项目只有 stdio(npx) 模式，需用 mcp-proxy / supergateway 转成 HTTP 后在页面添加；需 `TUSHARE_TOKEN` |
| 富途官方托管 MCP | `https://mcp.futunn.com/mcp` | 需授权 | OAuth/Token 授权，125 个工具（行情+账户+下单）。默认模拟盘，真实下单需显式 `env=real` |

> 清单中的 `yunjie/astock-mcp-server` 在 GitHub 上不存在（404），PyPI 也无同名包，因此**未接入**。

**部署**：`docker compose up -d` 会同时启动 `akshare-mcp` 容器（仅内网暴露 8081，不映射宿主机；MCP 本身无鉴权，统一由后端 `/api/mcp/*` 做 JWT 校验后代理）。

**行情便捷接口**（登录后可用，走默认行情 MCP）：

| 接口 | 参数 |
|------|------|
| `GET /api/mcp/market/realtime` | `symbol` |
| `GET /api/mcp/market/hist` | `symbol` `interval` `adjust` `recent_n` `indicators=MACD,RSI` |
| `GET /api/mcp/market/news` | `symbol` `recent_n` |
| `GET /api/mcp/market/valuation` | `symbol` `recent_n` |
| `GET /api/mcp/market/financial` | `symbol` `type=metrics\|balance\|income\|cashflow` |

**管理接口**：`GET /api/mcp/servers`、`POST /api/mcp/servers/:id/test`、`GET /api/mcp/servers/:id/tools`（登录用户）；增删改与 `POST /api/mcp/servers/:id/call` 调试台**仅管理员**（调试台可触达交易类工具，且服务地址由管理员配置，需防范 SSRF/误下单）。请求头里的鉴权 Token 只存后端，接口不回传明文。

**环境变量**：`MCP_AKSHARE_URL`（默认 `http://127.0.0.1:8081/mcp`；docker-compose 已设为 `http://akshare-mcp:8081/mcp`）。

---

## 桌面 / 安卓客户端

`client/` 目录提供 **Windows、macOS、Android** 客户端。客户端是「瘦客户端」：不内置后端，登录页的「服务器地址」默认预置为生产站 `http://www.quantmind.ltd`（构建时通过环境变量 `QUANTMIND_SERVER_URL` 可改），也可手动修改并点「测试」校验（请求 `GET /api/health`），地址会本地保存。

**生产站直接下载**（由 nginx 提供 `/downloads/`，文件放在服务器 `/root/astock/downloads/`，同目录有 `SHA256SUMS.txt`）：

| 平台 | 文件 |
|---|---|
| Android | `http://www.quantmind.ltd/downloads/QuantMind-<版本>-android.apk` |
| Windows x64（免安装便携版） | `http://www.quantmind.ltd/downloads/QuantMind-<版本>-win-x64-portable.exe` |
| macOS Intel | `http://www.quantmind.ltd/downloads/QuantMind-<版本>-mac-x64.zip` |
| macOS Apple Silicon | `http://www.quantmind.ltd/downloads/QuantMind-<版本>-mac-arm64.zip` |

> Linux 上无法生成 NSIS 安装包（需要可用的 wine）和 `.dmg`（需要 macOS），因此这里提供 Windows 便携版 exe 与 macOS zip（解压得到 QuantMind.app）。需要正式安装包时用下面的 GitHub Actions 流水线在 Windows / macOS runner 上构建。

**下载页的版本号**：网页「客户端下载」页不再写死版本，按顺序读取 ① 服务器 `downloads/versions.json`（格式 `{"version":"2.8.0","platforms":{"android":"2.8.0","windows":"2.8.0","macos":"2.8.0"}}`，`platforms` 可省略）；② 文件缺失时按 `/downloads/` 目录里实际存在的安装包，为每个平台取最高版本；③ 都拿不到时用构建时 `client/package.json` 的版本。发版只需把新包和 `versions.json` 放进 downloads 目录，无需改前端代码。

**获取安装包（GitHub Actions 流水线）**：
流水线文件在 `client/ci/client-release.yml`。自动推送使用的 GitHub App 没有 `workflows` 权限，需要有权限的账号本地执行一次 `mkdir -p .github/workflows && cp client/ci/client-release.yml .github/workflows/ && git add .github && git commit -m "ci: 启用客户端构建" && git push` 启用（之后改动 `client/ci/` 里的文件时同步一份）。推送与 `client/package.json` 版本一致的 tag（如 `v2.8.0`）即构建三端并发布到 GitHub Release；tag 与版本不一致会直接失败。也可在 Actions → `Build Clients` 手动运行，产物在 Artifacts。产物 `QuantMind-downloads-<版本>` 里是可原样放进服务器 downloads 目录的全部文件：`QuantMind-<版本>-android.apk`、`-win-x64-portable.exe`、`-mac-arm64.zip`、`-mac-x64.zip`，以及 `versions.json`、`SHA256SUMS.txt`。

**本地打包**（需 Node 20+）：

```bash
cd client && npm ci
npm run dist:win:portable   # 任意系统 -> release/*-win-x64-portable.exe
npm run dist:mac:zip        # 任意系统 -> release/*-mac-{x64,arm64}.zip
npm run dist:win        # NSIS 安装包，需在 Windows（或带 wine 的 Linux）上执行
npm run dist:mac        # .dmg，需在 macOS 上执行
npm run android:init    # 首次：生成 Android 工程（需 JDK17 + Android SDK）
npm run android:apk     # -> android/app/build/outputs/apk/debug/app-debug.apk
npm run electron        # 本机直接运行桌面端调试（先 npm run build:web）
```

**说明与限制**：
- 安装包**未做代码签名**：Windows 会出现 SmartScreen 提示，macOS 首次需「右键 → 打开」；APK 为 debug 签名，可直接侧载安装，上架应用商店需自行配置正式签名。
- 自建服务常用 `http://IP`，Android 已开启明文 HTTP；公网使用建议配 HTTPS。
- 服务端 CORS 目前为 `*`，客户端（`file://` / Capacitor）可直接跨域访问。

---

## API 接口文档

### 认证

所有需认证接口需携带 `Authorization: Bearer <token>` 请求头。

#### 公开接口

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/login` | 用户登录，返回 JWT Token |

#### 用户与看板

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/profile` | 当前用户信息 |
| `GET` | `/api/dashboard` | 看板全量数据（`?date=YYYYMMDD`） |
| `GET` | `/api/dashboard/overview` | 看板概览（多源聚合） |

#### 行情数据

| 方法 | 路径 | 参数 | 说明 |
|------|------|------|------|
| `GET` | `/api/market/sentiment` | `?days=7` | 市场情绪 |
| `GET` | `/api/market/sector-heat` | - | 板块热力图 |
| `GET` | `/api/market/limit-up` | `?type=zt` | 涨停板 |
| `GET` | `/api/market/dragon-tiger` | - | 龙虎榜 |
| `GET` | `/api/market/board-ladder` | - | 连板天梯 |
| `GET` | `/api/market/quote` | `?code=sh600519&source=sina` | 实时报价 |
| `GET` | `/api/market/kline` | `?code=sh600519&period=daily` | K 线数据 |
| `GET` | `/api/market/sectors` | - | 板块列表 |
| `POST` | `/api/market/fetch` | - | 触发东方财富数据拉取 |

#### AI 智能体

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/agents` | 列出所有智能体 |
| `POST` | `/api/agents` | 创建智能体 |
| `PUT` | `/api/agents/:id` | 更新智能体 |
| `DELETE` | `/api/agents/:id` | 删除智能体 |
| `GET` | `/api/skills` | 列出所有技能 |
| `POST` | `/api/agents/:id/skills` | 绑定技能 |
| `GET` | `/api/conversations` | 对话列表 |
| `POST` | `/api/conversations` | 创建对话 |
| `GET` | `/api/conversations/:id/messages` | 获取消息 |
| `POST` | `/api/conversations/:id/messages` | 发送消息 |
| `DELETE` | `/api/conversations/:id` | 删除对话 |

#### AI 供应商

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/ai-providers` | 列出 12 家供应商 |
| `POST` | `/api/ai-providers` | 添加供应商 |
| `PUT` | `/api/ai-providers/:id` | 更新配置 |
| `POST` | `/api/ai-providers/:id/test` | 测试连接 |

#### 策略

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/strategies` | 策略列表 |
| `GET` | `/api/strategy-signals` | 策略信号（`?strategy=&date=`） |

#### AI 选股

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/ai-stock-picks` | 筛选结果列表（分页） |
| `POST` | `/api/ai-stock-picks/run` | 触发 8 步筛选 |
| `GET` | `/api/ai-stock-picks/stats` | 统计概览 |

#### 管理

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/users` | 用户列表 |
| `POST` | `/api/users` | 创建用户 |
| `PUT` | `/api/users/:id` | 更新用户 |
| `DELETE` | `/api/users/:id` | 删除用户 |
| `GET` | `/api/audit-logs` | 审计日志（`?page=&module=&username=`） |

---

## 配置说明

所有配置通过环境变量完成，复制 `.env.example` 为 `.env` 后编辑：

### 核心配置

| 变量 | 默认值 | 必需 | 说明 |
|------|--------|------|------|
| `SERVER_PORT` | `8080` | - | 后端 HTTP 端口 |
| `GIN_MODE` | `debug` | - | Gin 模式（`debug` / `release`） |
| `DB_DRIVER` | `mysql` | - | 数据库驱动（`mysql` / `sqlite`） |
| `DB_HOST` | `mysql` | Docker | MySQL 主机名 |
| `DB_PORT` | `3306` | Docker | MySQL 端口 |
| `DB_USER` | `quantmind` | Docker | MySQL 用户名 |
| `DB_PASSWORD` | `quantmind123` | Docker | MySQL 密码 |
| `DB_NAME` | `quantmind` | Docker | 数据库名 |
| `JWT_SECRET` | `quantmind-secret-key-2026` | **是** | JWT 签名密钥（生产环境务必更换） |
| `ADMIN_USER` | `admin` | - | 初始管理员用户名 |
| `ADMIN_PASSWORD` | `Admin@2026!` | - | 初始管理员密码 |

### 消息队列

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `RABBITMQ_HOST` | `rabbitmq` | RabbitMQ 主机名 |
| `RABBITMQ_PORT` | `5672` | RabbitMQ 端口 |
| `RABBITMQ_USER` | `guest` | RabbitMQ 用户名 |
| `RABBITMQ_PASSWORD` | `guest` | RabbitMQ 密码 |

### AI 配置

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `AI_PROVIDER` | `deepseek` | 默认 AI 供应商 |
| `AI_API_KEY` | _(空)_ | 默认供应商 API Key |
| `AI_BASE_URL` | `https://api.deepseek.com/v1` | API Base URL |
| `AI_MODEL` | `deepseek-chat` | 模型名称 |

### 数据源配置

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `TUSHARE_TOKEN` | _(空)_ | Tushare Pro Token |
| `AKSHARE_SERVICE_URL` | `http://akshare:9090` | AkShare 微服务地址 |

> AI 供应商和 Tushare Token 均可在登录后通过 Web UI 进行配置，无需重启服务。

---

## 部署运维

### 更新代码（保留数据库）

```bash
# 拉取最新代码
git pull origin main

# 仅重建应用容器（MySQL 数据保留在 volume 中）
docker-compose up -d --build backend frontend akshare

# 验证服务状态
docker-compose ps
```

> **关键点**：`mysql_data` 和 `rabbitmq_data` 使用 Docker Volume 持久化，重建容器不会丢失数据。

### 数据库迁移

QuantMind 使用 GORM AutoMigrate，启动时自动执行 Schema 迁移：

```bash
# 查看 MySQL 数据
docker exec -it astock-mysql-1 mysql -uquantmind -pquantmind123 quantmind -e "SHOW TABLES;"

# 备份数据库
docker exec astock-mysql-1 mysqldump -uquantmind -pquantmind123 quantmind > backup_$(date +%Y%m%d).sql

# 恢复数据库
docker exec -i astock-mysql-1 mysql -uquantmind -pquantmind123 quantmind < backup_20260430.sql
```

### 日志查看

```bash
# 查看所有服务日志
docker-compose logs -f --tail=100

# 查看特定服务
docker-compose logs -f backend
docker-compose logs -f akshare

# RabbitMQ 管理台
open http://localhost:15672   # guest / guest
```

### 完全重建（清除所有数据）

```bash
# 停止并删除所有容器和 volume
docker-compose down -v

# 重新启动
docker-compose up -d
```

---

## 品牌规范

| 元素 | 值 | 用途 |
|------|-----|------|
| 主色 | `#735AED`（可在侧栏切换预设） | 品牌紫色 |
| 浅紫背景 | `#F0EDFA` | 选中状态 / 标签 |
| 页面背景 | `#EEF1F6` / 深色 `#121418` | 全局底色 + 柔光球 |
| 卡片色 | `#FFFFFF` | 内容容器 |
| 边框色 | `#E5E7EB` | 分隔线 |
| 涨（红） | `#EF4444` | 股票上涨 / 高评分 |
| 跌（绿） | `#22C55E` | 股票下跌 |
| Logo | `#513CC8` 圆角 + 白色 Q 闪电 | 品牌标识 |

---

## 版本记录

### v2.8（客户端）

- 客户端 Android / Windows / macOS 统一升到 2.8.0（`versionCode=20800`）。
- 下载页版本改为读取服务器 `downloads/versions.json`，缺失时自动探测目录中可用的安装包，不再硬编码。
- 重写 `client/ci/client-release.yml`（需复制到 `.github/workflows/` 启用）：推 `v2.8.0` tag 出三端包，产物命名与下载页一致，并自动生成 `versions.json` / `SHA256SUMS.txt`。

### v2.7.2

- **修复：Chrome 等浏览器登录页无法输入账号 / 密码**（每次只能输入一个字符后失去焦点）。原因是登录页的 `Field` 组件定义在 `LoginPage` 函数内部，每次输入触发重新渲染时都会生成新的组件类型，React 随之卸载并重建输入框，焦点丢失。已移到组件外部。
- 客户端 Android / Windows / macOS 同步为 2.7.2（`versionCode=20702`），桌面端与安卓端都包含此修复。

### v2.7.1

- 侧栏去掉分组标题（市场总览 / 研判智策 / 我的 / 系统管理），功能全部保留，组之间只留细分隔线。
- 「主题色」选择移到浅色 / 深色切换的上方。
- Android 客户端 2.7.1（`versionCode=20701`）；Windows / macOS 仍为 2.7.0。

### v2.7

- **Bug 修复**：审计日志页报错「页面加载异常 / a is not defined」——`AuditLogPage.jsx` 使用了 `a()` 却未从 `lib/colors` 导入；同时修复自选个股 / 小樊精选里同类的 `C is not defined`（全量 ESLint `no-undef` 扫描，现为 0）。错误边界在切换页面时自动复位，并新增「重试」按钮。
- **前端重构（玻璃质感 + 日夜主题，规范见 `docs/glass-design-spec.md`）**：主题改为 `<html data-theme="light|dark">`（存储键 `qm_theme`，兼容旧键 `theme`），首帧脚本防闪烁；新增 L1 玻璃（`.glass-card/.glass-shell`）、L2 浮层（`.glass-overlay`）、列表实底卡（`.card-pop`）、凹陷输入框（`.field`）、遮罩（`.mask`）与背景柔光球（`.ambient`）；品牌色运行时可换（侧栏「主题色」5 个预设，`applyBrandColor` 按日 / 夜分别换算）。禁止 `dark:` 前缀与原生 `<select>`（`npm run lint:rules` 拦截）。
- **组件参考 DawnUI 微交互**：弹性分段控件（选中块弹簧滑动）、弹性开关、按压回弹（`.press`）、弹跳点加载、玻璃下拉 `components/ui/select`、入场依次延迟（`.rise-stagger`）。
- **功能合并**：侧栏 18 项 → 12 项，相近功能合并为「一个菜单 + 页内分段切换」：市场资讯（股市播报 / 市场热榜 / 投资资讯）、个股研判（买卖决策 / 大师研判）、量化选股（隔夜套利 / 金策罗盘）、小樊推荐（自选个股 / 小樊精选）、数据与客户端（MCP 数据源 / 客户端下载）、用户与审计（用户管理 / 审计日志）。旧页面 key 全部保留，手机底栏改为 5 个 section。
- **性能**：页面懒加载（首屏 JS 由约 1.9MB 降到约 395KB，gzip 133KB）；记住上次页面与侧栏折叠状态。
- **客户端 2.7.0**（`versionCode=20700`）：Android / Windows / macOS 三端统一 2.7.0，下载页同步。

### v2.6

- **UI 重设计**：设计变量体系（尺寸 / 间距 / 同心圆角）+ 独立深色主题（浅色 / 深色 / 跟随系统），去除渐变 / 毛玻璃 / 阴影 / 3D，详见文末「UI 重设计」。
- **逐页复查**：浅色 / 深色 × 桌面 / 手机共 72 张页面截图 + 自动审计（横向溢出、截断、文字对比度）。修复：深色下 `text-gray-300/200` 占位文字过暗（追加 `dark:text-gray-500`，浅色不变）、`gray-400` 提亮、播报页统计卡显示 `undefined只`、MCP 页头在手机端按钮被挤成两行、自选 / 审计日志表格在手机端撑破页面（改为容器内横向滚动）、图标统一为 16/24 档位。
- **设计回归检查脚本** `npm run lint:design`。
- **客户端 2.6.0**（`versionCode=20600`）：新增 `@capacitor/status-bar`（状态栏随主题变色）；Android 图标 / 启动图改用扁平新 logo（`client/resources/android/` 已入库，自适应图标背景 `#513CC8`，启动图为深色底）；Electron 窗口底色随主题。下载地址版本号已更新为 2.6.0（安装包文件需上传到服务器 `downloads/` 目录）。

### v2.5

- **UI 重构（shadcn/ui + macOS 风格）**：引入 shadcn/ui 组件体系（`frontend/src/components/ui/`：Button/Card/Badge/Input/Tabs/Dialog/Sheet/Tooltip/Avatar 等，基于 Radix，`cn()` 工具在 `src/lib/utils.js`），颜色改为 CSS 变量 token（`tailwind.config.js` + `src/styles/index.css`），保留品牌紫 `#513CC8` 与红涨绿跌。侧边栏/顶栏/底部导航采用毛玻璃（`.mac-blur`），手机端菜单改为侧滑抽屉，登录页重做，品牌 Logo 组件 `components/Logo.jsx`。页面内部多数仍为原有组件，仅统一了配色并做了手机适配，后续可继续逐页换用 shadcn 组件。
- **手机端尺寸修复（网页手机端与 APK 共用同一套前端）**：去掉全局按钮 `min-height:44px` 与输入框强制 16px（16px 仅保留给 iOS），根字号统一 14px；手机顶栏显示页面标题（页面内 h1 在手机上隐藏避免重复）；适配刘海/底部安全区；修复隔夜套利、金策罗盘、MCP 数据源、买卖决策、用户管理、股市播报、游资打板、小樊精选等页面的按钮竖排折行、表格溢出、控制栏截断。
- **Android 图标/启动图改用网站 logo**：`client/resources/android/` 存放由 `frontend/public/logo.svg` 生成的 mipmap 与启动图，`client/scripts/patch-android.mjs` 在 `cap sync` 后自动覆盖到 `android/`。Windows/macOS 客户端图标仍为 Electron 默认图标。
- 客户端安装包升级为 **2.5.0**（`versionCode=20500`），下载地址见上表；同一 debug 签名，可覆盖安装旧版。APK 为 debug 签名、macOS zip 未签名。

### v2.4

- 客户端安装包升级为 **2.4.0**（生产站原先的 2.0.0 包是修复前构建的）：Android APK / Windows 便携版 / macOS(Intel+Apple Silicon) zip 均用最新前端重新打包，「客户端下载」页面同步显示 2.4.0。Android `versionName=2.4.0`，`versionCode = 主*10000+次*100+修订`（2.4.0 → 20400），由 `client/scripts/patch-android.mjs` 自动同步，可直接覆盖安装旧版（同一 debug 签名）。APK 为 debug 签名、macOS zip 未签名/未公证（首次打开请右键「打开」）
- 修复：看板大屏选择历史日期时，「大盘速览」的指数点位/涨跌幅不随日期变化（原来始终返回实时行情）。现在选择历史交易日时，后端用数据微服务日K计算该日收盘价、涨跌额、涨跌幅；今天/最新交易日仍用实时行情；情绪历史也只取该日及之前的记录。历史日期取不到数据时返回空（页面显示 `---`），不会用实时数据冒充
- 界面整体缩小：根字号由 16px 调为桌面 14px / 手机 15px，所有基于 rem 的字号、间距、侧栏宽度等比缩小，一屏显示更多内容
- 修复：自选股/大师研判/小凡选股/实时行情不能输入港股代码（提示"请输入6位股票代码"）。新增前端统一代码规范化 `frontend/src/utils/stockCode.js`，支持 A 股（600519 / sh600519）、港股（01164 / 1164 / h01164 / hk01164 / 1164.HK，统一为 `hk01164`）、美股（AAPL / usAAPL / BRK.B）
- 后端识别 `h`+数字港股简写（Go `marketOf` / `canonicalStockCode`，数据微服务 `market_of`/`hk_code`）；添加自选时校验并规范化代码，名称从数据微服务获取
- 自选行情批量接口与 5 日收盘价新增数据微服务(腾讯/新浪/Yahoo)兜底，港股/美股/东财不可达时仍能显示现价与涨跌幅；资金流向仅对 A 股请求
- 同步入库此前只存在于生产服务器的后端代码（港股/美股识别 `market_code.go`、数据微服务回退 `dataservice_fallback.go`、`tradecal.go` 等），避免从 GitHub 重新构建时丢失港股支持

### v2.3

- MCP 数据源：生产环境 akshare-one-mcp / china-stock-mcp(30 工具) / tushare-mcp-server(48 工具) 均在线；tushare 社区版仅支持 stdio，通过 `backend/mcp_service/Dockerfile.tushare`（mcp-proxy 桥接，并修复上游缺依赖 six、缺 tools capability、Host 校验 421 等问题）转成 HTTP
- china-stock-mcp 默认启用（不再需要 `--profile extra`）；tushare-mcp 的 `TUSHARE_TOKEN` 从服务器 `.env` 注入（`.env` 已 gitignore）
- 富途官方托管 MCP 需用户自己的 OAuth Bearer Token，未授权时页面给出授权指引而非原始 401
- 新增「客户端下载」页面（侧边栏「客户端」分组），提供 Android / Windows / macOS 安装包下载，自动显示文件大小与 SHA-256

### v2.2

- 新增 MCP 数据源：内置 Go 版 MCP(Streamable HTTP) 客户端，默认接入 akshare-one-mcp，提供管理页、工具浏览、调试台与行情便捷接口
- docker-compose 新增 `akshare-mcp` 服务（及可选 `china-stock-mcp`）
- 新增 Windows / macOS / Android 客户端（登录页配置服务器地址）及 GitHub Actions 构建发布流水线
- 新增公开接口 `GET /api/health`
- 生产部署（docker compose）：frontend 挂载 `./downloads` 并通过 `/downloads/` 提供客户端安装包下载

### v2.1（2026-05-03）

**README 专业化重写：**
- 新增功能架构图（6 模块 2×3 网格，类似 AIOPS 风格）
- 新增技术架构流程图（5 层分层架构）
- 新增页面预览截图（登录页）
- 完善 API 文档至 40+ 接口
- 新增部署运维章节（更新 / 备份 / 迁移 / 日志）

**隔夜套利优化：**
- 每页展示 5 只股票（原 20 只）
- 评分 ≥ 80 红色高亮（更直观）
- 完善分页翻页功能

**看板大屏修复：**
- 统一热力板块和热力概念卡片样式
- 卡片高度对齐，内容格式一致

**UI 主题统一：**
- 彻底替换所有 amber 色为 `#513CC8` 紫色系
- K 线图 MA5 保留金色 `#F59E0B`（金融图表标准配色）

### v2.0（2026-04-30）

- 新增游资打板完整页面（月历网格 + 排行 + 个股）
- 看板大屏现代化日历组件
- 情绪温度计 UI 优化
- 修复 Tushare 成交额单位换算错误
- 建立多源数据回退优先级

### v1.x

- 平台基础功能搭建
- 9 套量化策略 + 评分体系
- 4 个 Hermes Agent 智能体
- 实时行情 4 通道接入
- 审计日志全链路追踪

---

## 致谢

QuantMind 集成了以下优秀开源项目的思想和技术：

| 项目 | 说明 |
|------|------|
| [Qlib](https://github.com/microsoft/qlib) | 微软量化研究框架 |
| [VeighNa](https://github.com/vnpy/vnpy) | 国内最流行的开源量化平台 |
| [AKShare](https://github.com/akfamily/akshare) | A 股数据接口库 |
| [BaoStock](http://baostock.com) | 证券数据工具包 |
| [Tushare](https://tushare.pro) | 金融数据接口平台 |

---

## 许可证

[MIT License](LICENSE)

---

<p align="center">
  <img src="frontend/public/logo.svg" width="24" height="24" alt="Q" />
  <br/>
  <strong>QuantMind</strong> — 智能量化 · 数据驱动 · AI 赋能投资决策
  <br/>
  <sub>Built with Go + React + AI</sub>
</p>

## UI 重设计（设计变量 + 深色主题）
- 设计变量集中在 `frontend/src/styles/tokens.css`：尺寸 16/24/32/40（展示级 48/64）、间距 4 的倍数、圆角 4/8/12/16（同心：内圆角 = max(0, 外圆角 − 内边距)）、字号 12/14/16/20/24/32。
- 无渐变、毛玻璃、阴影、3D；层级靠表面明度 + 1px 边框。
- 深色主题独立设计：背景 `#121418` → 卡片 `#1B1E24` → 浮层 `#252931`；主文字 `#E6E8EC`（约 15:1）；品牌/涨跌/警示色换为柔和浅色调，均 ≥ 4.5:1。浅色主题保持原值。
- 主题切换：浅色 / 深色 / 跟随系统（`frontend/src/lib/theme.js`，侧栏与登录页有切换控件）；Electron 同步窗口底色。
- 图表/Canvas 通过 `frontend/src/lib/colors.js` 读取主题变量，主题切换后重绘。
- 设计回归检查：`cd frontend && npm run lint:design`（`scripts/check-design.mjs`）。扫描 `src/**` 中的渐变 / 阴影 / 毛玻璃 / 3D、非 4 倍数间距、非档位圆角与字号、图标尺寸、十六进制与 `rgb()` 字面量、不随主题变化的 `text-white`/`bg-white` 等；同时校验 `tokens.css`：`.dark` 覆盖全部颜色变量，深色三层表面固定为 `#121418 / #1B1E24 / #252931`，文字与色阶 ≥ 4.5:1，浅色主题关键对比度回归保护。个别例外在行尾写 `// design-ignore: 原因`。当前 0 error / 0 warning，建议在 CI 里加一步。
- Android 状态栏：已安装 `@capacitor/status-bar`，随主题切换背景与图标明暗（`capacitor.config.json` 的 `plugins.StatusBar` 为启动默认值）。
