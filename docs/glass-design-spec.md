# 元擎智算平台 · 玻璃质感与日夜主题规范

> 适用范围：`frontend/`（React 18 + Vite + Tailwind 3，JSX）。
> 唯一来源：`frontend/src/styles/index.css`（CSS 变量与组件类）、`frontend/src/utils/theme.js`（主题与品牌色）。
> 本文数值取自当前实现；若与 `docs/skills/cloudcenter-frontend-spec/` 里的旧描述冲突（如「backdrop-filter 只允许出现在浮层」「浮层纯白不透明」「字重只有 400/500」），**以本文和 `index.css` 为准**。

---

## 1. 总原则

1. **令牌化**：颜色、玻璃、阴影、圆角、间距全部来自 CSS 变量，组件只引用，不写裸值。
2. **深色是独立设计，不是反色**：近黑深灰底，品牌色提亮并柔化；所有深色值只写在 `[data-theme='dark']` 下。
3. **日夜自动切换**：组件里不写日夜分支，变量一换，整站跟着换。
4. **玻璃要克制**：大面积结构（外壳、面板、顶栏、浮层）用模糊玻璃；列表里重复出现的卡片用实底，不逐张模糊。
5. **品牌色运行时可换**：不得把 `#735AED` 写进组件或 Tailwind 配置。

## 2. 主题切换机制

| 项 | 约定 |
|---|---|
| 切换方式 | 给 `<html>` 设置 `data-theme="light"` 或 `"dark"` |
| 存储 | `localStorage.yq_theme`，取值 `light`（默认）/ `dark` / `system` |
| 防闪烁 | `index.html` 内联脚本在首屏渲染前读取 `yq_theme` 并设置 `data-theme` |
| 入口 | `utils/theme.js`：`applyTheme(t)`、`getTheme()`、`resolveTheme(t)`、`initTheme()` |
| `system` | 按 `prefers-color-scheme` 解析为 light / dark |
| 切换后 | `applyTheme` 会重新调用 `applyBrandColor`，品牌色按当前主题重算；并派发 `yq-theme` 事件（图表等监听它刷新） |
| 浏览器控件 | 深色下 `color-scheme: dark`（原生滚动条、表单控件随之变深） |

**禁止**：`dark:` Tailwind 前缀（`npm run lint:rules` 会拦截）。

## 3. 玻璃的四个要素

1. **模糊**：`--blur: blur(24px) saturate(180%)`，日夜通用。
2. **半透明底**：用 `--surface` / `--raised` / `--sunken` 三档表示层级。
3. **高光边**：外层 1px `--line` 描边 + 顶部内高光 `inset 0 1px 0 var(--rim-hi)`。
4. **高光环**：`::after` 画 1px 渐变环，上下亮、中间透：
   `linear-gradient(180deg, --rim-hi 0%, --rim-lo 30%, transparent 50%, --rim-lo 75%, --rim-hi 100%)`，用 mask 挖空只留 1px 环。
   用 `::after` 是为了避开各组件已占用的 `::before`。

## 4. 层级

| 层级 | 变量 | 典型用途 | 模糊 | 圆角 |
|---|---|---|---|---|
| 背景 | `--bg` + 三个柔光球 + 背景照片 | 页面底 | — | — |
| L1 玻璃 | `--surface` | 外壳、面板、`.card`、顶栏、页脚、默认按钮 | 有 | 24px（顶栏 32px） |
| L2 浮起 | `--raised` | 弹窗、下拉、抽屉、Toast、`.card-pop`、输入框聚焦态 | 弹窗类有；`.card-pop` 无 | 16px |
| 凹陷 | `--sunken` | 输入框、控件底、标签底 | 无 | 胶囊 999px |

## 5. 日间（light）令牌

### 5.1 表面与光影

| 变量 | 值 |
|---|---|
| `--bg` | `#eef1f6` |
| `--surface` | `rgb(255 255 255 / 0.58)` |
| `--raised` | `rgb(255 255 255 / 0.8)` |
| `--sunken` | `rgb(120 128 148 / 0.1)` |
| `--line` | `rgb(20 30 60 / 0.08)` |
| `--rim-hi` / `--rim-lo` | `rgb(255 255 255 / 0.95)` / `rgb(255 255 255 / 0.35)` |
| `--shadow` | `0 1px 1px rgb(20 30 60/.04), 0 12px 32px -8px rgb(20 30 60/.12)` |
| `--shadow-pop`（浮层） | `0 2px 4px rgb(20 30 60/.06), 0 24px 56px -12px rgb(20 30 60/.28)` |
| `--ec-mask`（遮罩） | `rgb(10 14 24 / 0.28)`，背后模糊 6px |
| `--img-dim` | `1`（图片不压暗） |

### 5.2 背景柔光

| 变量 | 值 |
|---|---|
| `--amb-1` | 主色 34%（`rgb(var(--c-primary) / 0.34)`） |
| `--amb-2` | `rgb(255 185 129 / 0.5)`（暖橙） |
| `--amb-3` | `rgb(107 216 222 / 0.45)`（青） |
| `--amb-photo` | `/brand/console-demo.webp`，透明度 0.18，模糊 60px，饱和度 1.3 |

三个柔光球为 `.ambient .o1/.o2/.o3`，圆形、`filter: blur(80px)`，固定在页面底层。

### 5.3 文字与语义色（RGB 三元组）

| 令牌 | 值 | 说明 |
|---|---|---|
| `--c-fg` / `--c-fg-title` | `28 31 38` | 正文 / 标题 |
| `--c-fg-muted` | `90 97 112` | 次要文字 |
| `--c-fg-subtle` | `100 107 122` | 弱化文字（占位、辅助信息） |
| `--c-fg-inverse` | `255 255 255` | 反白文字 |
| `--c-primary` | `115 90 237` | 品牌色（`#735AED`） |
| `--c-primary-text` | `72 59 186` | 品牌文字色 |
| `--c-primary-on` | `255 255 255` | 品牌色上的文字 |
| `--c-success` / `-text` | `34 160 94` / `21 118 61` | 成功 |
| `--c-warning` / `-text` | `226 131 45` / `158 82 0` | 警告 |
| `--c-danger` / `-text` | `222 59 61` / `183 24 36` | 危险 |
| `--c-info` / `-text` | `18 137 231` / `14 96 176` | 信息 |
| `--c-card` / `--c-muted` / `--c-hover` | `255 255 255` / `231 234 241` / `224 228 237` | 实底卡片 / 弱底 / 悬停底 |
| `--c-line` / `--c-line-strong` | `226 230 238` / `190 196 210` | 分隔线 / 强边框 |

## 6. 夜间（dark）令牌

### 6.1 表面与光影

| 变量 | 值 |
|---|---|
| `--bg` | `#121418` |
| `--surface` | `rgb(27 30 36 / 0.62)` |
| `--raised` | `rgb(37 41 49 / 0.78)` |
| `--sunken` | `rgb(255 255 255 / 0.06)` |
| `--line` | `rgb(255 255 255 / 0.08)` |
| `--rim-hi` / `--rim-lo` | `rgb(255 255 255 / 0.22)` / `rgb(255 255 255 / 0.04)` |
| `--shadow` | `0 12px 32px -8px rgb(0 0 0 / 0.55)` |
| `--shadow-pop` | `0 24px 56px -12px rgb(0 0 0 / 0.7)` |
| `--ec-mask` | `rgb(10 14 24 / 0.5)` |
| `--img-dim` | `0.86`（所有 `<img>` 压暗，避免刺眼） |

> `logo-mark` 内的图片与 `.vendor-mask`、`.no-dim` 不压暗（`filter: none`）。

### 6.2 背景柔光

| 变量 | 值 |
|---|---|
| `--amb-1` | 主色 22% |
| `--amb-2` | `rgb(125 69 15 / 0.35)`（深琥珀） |
| `--amb-3` | `rgb(0 84 89 / 0.4)`（深青） |
| `--amb-photo` | `/brand/console-demo-dark.webp`，透明度 0.12 |

### 6.3 文字与语义色（RGB 三元组）

| 令牌 | 值 | 说明 |
|---|---|---|
| `--c-fg` | `230 232 236` | 正文 |
| `--c-fg-title` | `242 243 246` | 标题 |
| `--c-fg-muted` | `164 170 181` | 次要文字 |
| `--c-fg-subtle` | `138 144 155` | 弱化文字 |
| `--c-fg-inverse` | `18 20 24` | 反白文字 |
| `--c-primary` | `169 160 252` | 品牌色（提亮） |
| `--c-primary-text` | `198 192 255` | 品牌文字色 |
| `--c-primary-on` | `18 20 24` | **品牌色上的文字改深色**（日间是白） |
| `--c-success` / `-text` | `52 190 120` / `110 220 160` | 成功 |
| `--c-warning` / `-text` | `237 185 124` / `237 185 124` | 警告 |
| `--c-danger` / `-text` | `242 160 143` / `242 160 143` | 危险 |
| `--c-info` / `-text` | `141 180 240` / `141 180 240` | 信息 |
| `--c-card` / `--c-muted` / `--c-hover` | `31 34 41` / `43 47 56` / `52 57 67` | 实底卡片 / 弱底 / 悬停底 |
| `--c-line` / `--c-line-strong` | `52 57 67` / `80 86 100` | 分隔线 / 强边框 |

## 7. 日夜差异规律

| 维度 | 日间 | 夜间 |
|---|---|---|
| 背景 | 浅灰蓝 `#eef1f6` | 近黑 `#121418` |
| 玻璃底 | 白色半透明（58% / 80%） | 深灰半透明（62% / 78%） |
| 高光 | 强（白 95%） | 弱（白 22%） |
| 阴影 | 淡蓝灰、较轻 | 纯黑、更深更重 |
| 品牌与状态色 | 标准饱和度 | **整体提亮、降饱和** |
| 品牌色上的文字 | 白 | 深色 `18 20 24` |
| 图片 | 原亮度 | 压暗到 86% |
| 柔光球 | 鲜亮（主色 / 暖橙 / 青） | 收敛（主色 / 深琥珀 / 深青） |
| 背景照片 | 透明度 0.18 | 深色版，透明度 0.12 |
| 遮罩 | 28% | 50% |

## 8. 品牌色的运行时换算

`applyBrandColor(hex)`（`utils/theme.js`）在运行时写入三个变量：

| 变量 | 日间 | 夜间 |
|---|---|---|
| `--c-primary` | 品牌色原样 | 向白色混合 42%（提亮、柔化，保证对比度） |
| `--c-primary-text` | 向黑色混合 22%（压暗） | 向白色混合 62% |
| `--c-primary-on` | `255 255 255` | `18 20 24` |

预设品牌色：元擎紫 `#735AED`（默认）、海蓝 `#2F6BFF`、青碧 `#0EA5A4`、玫红 `#E5489A`、琥珀 `#D97706`。

## 9. 组件的玻璃写法

| 组件 | 类 / 写法 | 要点 |
|---|---|---|
| 外壳、面板、卡片 | `.glass-shell` / `.glass-panel` / `.card` | `--surface` 底 + 模糊 + `--line` 描边 + 高光环，圆角 24px |
| 弹窗、下拉、抽屉 | `.glass-overlay` / `.surface` | `--raised` 底 + 模糊 + `--shadow-pop`，圆角 16px |
| 列表重复卡片 | `.card-pop` | **取消模糊**，`--raised` 实底，保留高光边；悬停上移 2px |
| 遮罩 | `.mask` | `--ec-mask` + 背后模糊 6px |
| 输入框 | `.field` | `--sunken` 底、1px 透明边、胶囊圆角；悬停显示 `--line` 边；**聚焦**变品牌色边 + `--raised` 底；错误态红边 |
| 默认按钮 | `.btn-default` | `--surface` 底 + 模糊，内描边 `--line`，顶部高光；悬停变 `--raised` |
| 主按钮 | `.btn-primary` | 品牌色实底，`inset 0 1px 0 rgb(255 255 255/.28)` + `0 6px 16px -6px` 同色柔阴影；悬停 `opacity .92` |
| 顶栏 | `.tech-header > nav`、`.app-header` | 玻璃在 `nav` 上；高度 76px，圆角 32px；下拉面板与 `nav` 同级、各自独立模糊 |
| 入场动效 | `.card` 等 | `translateY(12px)→0` + 淡入，加在玻璃元素自身，同级依次延迟 |

## 10. 必须遵守的规则

1. 颜色、阴影、模糊只用变量；不写裸色值，不用 `dark:`，不用 Tailwind 调色板类（`bg-white`、`gray-*`）。
2. **不要嵌套 `backdrop-filter`**：嵌套的模糊会失效。需要「玻璃里再放下拉」时，让下拉与玻璃容器同级，或用 `Portal` 渲染到 `body`。
3. **重复出现的卡片用 `.card-pop`**，不要给每张卡都加模糊（性能与可读性）。
4. 浮层必须用 `--raised`（`.glass-overlay`），不要把浮层文字直接放在 `--surface` 上。
5. 文字层级：正文 `text-fg`，次要 `text-fg-muted`，`text-fg-subtle` 只用于占位和辅助信息，不用于需要阅读的正文。
6. 状态不能只靠颜色，要用「圆点 + 文字」或标签成对表达。
7. 页面根节点不加背景色，底色由全局背景和柔光球提供。
8. 品牌色不得写死；要用品牌色请用 `bg-primary`、`text-primary-text`、`bg-primary-soft` 等语义类。
9. 品牌渐变、柔光等装饰色同样从令牌派生（如 `rgb(var(--c-primary) / 0.34)`）。
10. `prefers-reduced-motion: reduce` 下，所有动画与过渡时长归零（全局已处理，勿覆盖）。

## 11. 新增或修改界面的检查清单

- [ ] 没有裸色值、`dark:`、Tailwind 调色板类
- [ ] 玻璃层级选对：外壳 / 面板用 L1，浮层用 L2，重复卡片用 `.card-pop`
- [ ] 没有嵌套的 `backdrop-filter`
- [ ] 浅色、深色各截图一次；检查文字对比度、描边是否可见、阴影是否过重
- [ ] 深色下品牌色按钮文字为深色、图片没有刺眼
- [ ] 切换主色后（至少换一个预设）界面仍协调
- [ ] 窄屏（约 390 / 760 宽）无遮挡、无溢出
- [ ] 跑 `cd frontend && npm run lint:rules && npm run build`

## 12. 相关文件

| 文件 | 内容 |
|---|---|
| `frontend/src/styles/index.css` | 全部令牌（`:root` 与 `[data-theme='dark']`）、玻璃类、`.field`、按钮、`.ambient` 背景 |
| `frontend/src/utils/theme.js` | 主题切换、品牌色换算 |
| `frontend/index.html` | 首屏防闪烁的主题脚本 |
| `frontend/scripts/check-rules.mjs` | 静态规则检查（禁 `dark:`、裸十六进制色、原生 `select` 等） |
| `frontend/public/brand/console-demo*.webp` | 日 / 夜背景照片 |
