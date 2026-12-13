// v2.8.0 数据源健康度面板（只读）
// 布局：顶部 6 个源的健康胶囊 → 中间趋势折线（1h / 24h / 7d，可切成功率 / P95 / 调用量）→ 下方回退链与最近失败事件。
// 文案规矩：同一信息只出现一次；状态 / 占比 / 趋势 / 延迟用图形表达，文字只留名词、数值单位、数据来源和「数据不足」。
// 数据全部来自后端对外请求的真实埋点；窗口内没有调用的源显示「未知」，折线在无调用的时间段断开，不做插值或填充。
// 样式只用设计令牌（docs/glass-design-spec.md）：面板 L1 玻璃（glass-card），重复出现的胶囊用 card-pop 实底。
import { useState, useEffect, useCallback, useMemo } from 'react'
import { Activity, RefreshCw, AlertTriangle, Info, CheckCircle2, Zap, Undo2 } from 'lucide-react'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { getDsHealthSummary, getDsHealthTimeseries, getDsHealthEvents } from '../services/ds_health_api'
import Segmented from '../components/ui/segmented'
import { Skeleton } from '../components/ui/skeleton'
import { tooltipStyle } from '../lib/colors'
import { cn } from '../lib/utils'

const UNKNOWN = '未知'
const REFRESH_MS = 60000

// 每个源一条折线的颜色（取自主题色阶，随日夜自动切换；品牌色换了 Tushare 线跟着换）
const SOURCE_COLOR = {
  tushare: 'rgb(var(--primary))',
  eastmoney: 'rgb(var(--amber-500))',
  sina: 'rgb(var(--pink-500))',
  tencent: 'rgb(var(--teal-500))',
  akshare: 'rgb(var(--blue-500))',
  baostock: 'rgb(var(--gray-400))',
}
const SOURCE_ORDER = ['tushare', 'eastmoney', 'sina', 'tencent', 'akshare', 'baostock']

const RANGES = [
  { value: '1h', label: '1 小时' },
  { value: '24h', label: '24 小时' },
  { value: '7d', label: '7 天' },
]
const METRICS = [
  { value: 'rate', label: '成功率' },
  { value: 'p95', label: 'P95 延迟' },
  { value: 'calls', label: '调用量' },
]

// ---------- 格式化 ----------
const validDate = (t) => {
  if (!t) return null
  const d = new Date(t)
  return Number.isNaN(d.getTime()) || d.getFullYear() < 2000 ? null : d
}
const pad = (n) => String(n).padStart(2, '0')
const fmtDateTime = (t) => {
  const d = validDate(t)
  return d ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : null
}
const fmtClock = (t) => {
  const d = validDate(t)
  return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : ''
}
const fmtAxis = (t, range) => {
  const d = validDate(t)
  if (!d) return ''
  return range === '7d' ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const fmtRate = (r) => (r == null ? UNKNOWN : `${r.toFixed(r >= 99.995 ? 0 : 2)}%`)
const fmtMs = (ms) => {
  if (ms == null) return UNKNOWN
  if (ms < 0) return '>30s'
  return ms >= 1000 ? `≤${(ms / 1000).toFixed(ms % 1000 ? 1 : 0)}s` : `≤${ms}ms`
}
const fmtCount = (n) => (n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n))
const errText = (e) => e?.response?.data?.message || e?.message || '加载失败'

// ---------- 健康状态：圆点颜色表达，名称放在 aria-label / title ----------
function healthOf(s) {
  if (!s) return { key: 'unknown', label: UNKNOWN, dot: 'text-fg-subtle', text: 'text-fg-subtle' }
  if (!s.instrumented) return { key: 'off', label: '未接入', dot: 'text-fg-subtle', text: 'text-fg-subtle' }
  if (!s.calls || s.success_rate == null) return { key: 'idle', label: '无调用', dot: 'text-fg-subtle', text: 'text-fg-subtle' }
  if (s.success_rate >= 95) return { key: 'ok', label: '正常', dot: 'text-success', text: 'text-success-text' }
  if (s.success_rate >= 80) return { key: 'warn', label: '降级', dot: 'text-warning', text: 'text-warning-text' }
  return { key: 'bad', label: '异常', dot: 'text-danger', text: 'text-danger-text' }
}

function ErrorRow({ message, onRetry }) {
  return (
    <div className="flex flex-col items-center gap-2 p-8 text-center">
      <AlertTriangle size={24} className="text-danger-text" />
      <p className="text-sm text-danger-text">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="btn-default press flex h-8 items-center gap-2 rounded-full px-4 text-xs">
          <RefreshCw size={16} /> 重试
        </button>
      )}
    </div>
  )
}

function EmptyRow({ icon: Icon = Info, title, desc }) {
  return (
    <div className="flex flex-col items-center gap-2 p-8 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-sunken text-fg-subtle"><Icon size={16} /></span>
      <p className="text-sm text-fg-muted">{title}</p>
      {desc && <p className="max-w-md text-xs text-fg-subtle">{desc}</p>}
    </div>
  )
}

// ---------- 健康胶囊 ----------
// 状态 = 圆点；成功率 = 数字 + 条（绿为成功、红为失败）；文字只留源名、数值和单位。
function SourcePill({ s }) {
  const h = healthOf(s)
  const last = fmtDateTime(s.last_fail_at)
  const has = s.instrumented && s.success_rate != null
  return (
    <div className="card-pop flex min-w-0 flex-col gap-2 px-4 py-3" title={s.note || undefined}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-semibold text-fg-title">{s.label}</span>
        <span className={cn('dot shrink-0', h.dot, h.key === 'bad' && 'live')} role="img" aria-label={h.label} title={h.label} />
      </div>
      {!s.instrumented ? (
        <p className="py-2 text-sm text-fg-subtle">未接入</p>
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <span className={cn('text-xl font-semibold tabular-nums', has ? 'text-fg-title' : 'text-fg-subtle')}>{has ? fmtRate(s.success_rate) : '数据不足'}</span>
            {s.p95_ms != null && <span className="text-xs tabular-nums text-fg-muted">P95 {fmtMs(s.p95_ms)}</span>}
          </div>
          <div className="flex h-1 overflow-hidden rounded-full bg-sunken" aria-hidden>
            {has && <><span className="bg-success" style={{ width: `${s.success_rate}%` }} /><span className="bg-danger" style={{ width: `${100 - s.success_rate}%` }} /></>}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-fg-subtle">
            <span className="flex items-center gap-3">
              <span>{fmtCount(s.calls)} 次</span>
              {s.fallback > 0 && <span className="inline-flex items-center gap-1" title="回退"><Undo2 size={16} />{fmtCount(s.fallback)}</span>}
            </span>
            {last && <span className="inline-flex items-center gap-1 truncate" title={s.last_error || ''}><AlertTriangle size={16} className="text-danger-text" />{last.slice(6, 11)}</span>}
          </div>
        </>
      )}
    </div>
  )
}

function PillSkeleton() {
  return (
    <div className="card-pop flex flex-col gap-3 px-4 py-3">
      <div className="flex justify-between"><Skeleton className="h-4 w-20" /><Skeleton className="h-4 w-12" /></div>
      <div className="flex items-end justify-between"><Skeleton className="h-8 w-24" /><Skeleton className="h-4 w-12" /></div>
      <Skeleton className="h-4 w-full" />
    </div>
  )
}

// ---------- 趋势 ----------
function TrendTooltip({ active, payload, label, metric, range }) {
  if (!active || !payload?.length) return null
  const d = validDate(label)
  const head = d ? `${range === '7d' ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` : ''}${fmtClock(label)} 起` : ''
  const rows = payload.filter((p) => p.value != null)
  return (
    <div style={tooltipStyle(12)} className="min-w-40 px-3 py-2">
      <p className="mb-1 text-xs text-fg-subtle">{head}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-fg-subtle">数据不足</p>
      ) : rows.map((p) => {
        const raw = p.payload[`${p.dataKey}__raw`]
        const v = metric === 'rate' ? fmtRate(p.value) : metric === 'p95' ? fmtMs(raw) : `${p.value} 次`
        return (
          <p key={p.dataKey} className="flex items-center justify-between gap-4 text-xs">
            <span className="flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: p.color }} />{p.name}</span>
            <span className="tabular-nums">{v}</span>
          </p>
        )
      })}
    </div>
  )
}

function TrendPanel({ range, setRange, metric, setMetric, ts, loading, error, onRetry, labelOf }) {
  const [hidden, setHidden] = useState({})
  const series = ts?.series || []

  const { rows, keys, yDomain } = useMemo(() => {
    const ks = series.filter((s) => s.points.some((p) => p.calls > 0)).map((s) => s.key)
    const n = series[0]?.points?.length || 0
    const out = []
    let min = 100
    let max = 0
    for (let i = 0; i < n; i++) {
      const row = { t: series[0].points[i].t }
      for (const s of series) {
        const p = s.points[i]
        let v = null
        if (metric === 'rate') v = p.success_rate
        else if (metric === 'p95') { v = p.p95_ms == null ? null : p.p95_ms < 0 ? 30000 : p.p95_ms; row[`${s.key}__raw`] = p.p95_ms }
        else v = p.calls > 0 ? p.calls : null
        row[s.key] = v
        if (v != null && !hidden[s.key]) { min = Math.min(min, v); max = Math.max(max, v) }
      }
      out.push(row)
    }
    const dom = metric === 'rate' ? [Math.max(0, Math.floor((Math.min(min, 95) - 2) / 5) * 5), 100] : [0, 'auto']
    return { rows: out, keys: ks, yDomain: dom }
  }, [series, metric, hidden])

  const yFmt = (v) => (metric === 'rate' ? `${v}%` : metric === 'p95' ? (v >= 1000 ? `${v / 1000}s` : `${v}ms`) : fmtCount(v))

  return (
    <section className="glass-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <div>
          <h2 className="text-base font-semibold text-fg-title">趋势</h2>
          {ts && <p className="text-xs text-fg-subtle">每点 {ts.step_seconds >= 3600 ? `${ts.step_seconds / 3600} 小时` : `${ts.step_seconds / 60} 分钟`}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented ariaLabel="指标" options={METRICS} value={metric} onChange={setMetric} />
          <Segmented ariaLabel="时间范围" options={RANGES} value={range} onChange={setRange} />
        </div>
      </div>

      {keys.length > 0 && (
        <div className="flex flex-wrap gap-2 px-4 pt-3" role="group" aria-label="显示的数据源">
          {keys.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={!hidden[k]}
              onClick={() => setHidden((h) => ({ ...h, [k]: !h[k] }))}
              className={cn('press inline-flex h-6 items-center gap-1 rounded-full bg-sunken px-2 text-xs transition-opacity', hidden[k] ? 'text-fg-subtle opacity-60' : 'text-fg')}
            >
              <span className="size-2 rounded-full" style={{ background: hidden[k] ? 'rgb(var(--fg-subtle))' : SOURCE_COLOR[k] }} />
              {labelOf(k)}
            </button>
          ))}
        </div>
      )}

      <div className="h-72 px-2 pb-2 pt-2">
        {error ? (
          <ErrorRow message={`趋势加载失败：${error}`} onRetry={onRetry} />
        ) : loading && !ts ? (
          <div className="flex h-full flex-col justify-end gap-2 px-2 pb-4">
            <Skeleton className="h-full w-full" />
          </div>
        ) : keys.length === 0 ? (
          <EmptyRow icon={Activity} title="数据不足" />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="rgb(var(--border))" strokeDasharray="4 4" vertical={false} />
              <XAxis
                dataKey="t"
                tickFormatter={(t) => fmtAxis(t, range)}
                tick={{ fontSize: 12, fill: 'rgb(var(--fg-subtle))' }}
                axisLine={{ stroke: 'rgb(var(--border))' }}
                tickLine={false}
                minTickGap={32}
              />
              <YAxis
                domain={yDomain}
                tickFormatter={yFmt}
                tick={{ fontSize: 12, fill: 'rgb(var(--fg-subtle))' }}
                axisLine={false}
                tickLine={false}
                width={48}
                allowDecimals={false}
              />
              <Tooltip content={<TrendTooltip metric={metric} range={range} />} cursor={{ stroke: 'rgb(var(--border-strong))' }} />
              {keys.map((k) => (
                <Line
                  key={k}
                  type="monotone"
                  dataKey={k}
                  name={labelOf(k)}
                  stroke={SOURCE_COLOR[k]}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 0 }}
                  connectNulls={false}
                  hide={!!hidden[k]}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  )
}

// ---------- 回退链 ----------
// 只画图：节点从左到右即调用顺序；节点圆点 = 该源当前健康；高亮节点 = 当前实际在用的级别。
// 当前级别 = 顺序里第一个「正常 / 降级」且未熔断的源；它之前的源已被跳过（变淡、连线标红），之后的源待命（虚线）。
const USABLE = new Set(['ok', 'warn'])

function emBreakerState(breakers) {
  const open = breakers.filter((b) => b.open)
  return { any: open.length > 0, all: breakers.length > 0 && open.length === breakers.length, left: Math.max(0, ...open.map((b) => b.open_seconds_left || 0)), hosts: open.map((b) => b.host) }
}

function ChainRow({ c, healthByKey, labelOf, em }) {
  const usable = (k) => USABLE.has((healthByKey[k] || healthOf(null)).key) && !(k === 'eastmoney' && em.all)
  const cur = c.order.findIndex(usable)
  const aria = `${c.data}：${c.order.map((k, i) => `${labelOf(k)}${i === cur ? '（当前）' : ''}`).join(' → ')}`
  return (
    <div className="flex flex-col gap-2 border-t border-border px-4 py-3 md:flex-row md:items-center md:gap-4" aria-label={aria}>
      <span className="text-sm font-medium text-fg-title md:w-36 md:shrink-0">{c.data}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-y-2" aria-hidden>
        {c.order.map((k, i) => {
          const h = healthByKey[k] || healthOf(null)
          const skipped = cur >= 0 && i < cur
          const active = i === cur
          const breaker = k === 'eastmoney' && em.any
          // 连线：已发生的切换（上一级不可用）为红色实线；当前级别之后待命为灰色虚线
          const lit = cur < 0 || i <= cur
          return (
            <span key={k} className="inline-flex shrink-0 items-center">
              {i > 0 && (
                <span className="mx-1 inline-flex items-center">
                  <span className={cn('w-6 border-t-2', lit ? 'border-solid border-danger' : 'border-dashed border-border-strong')} />
                  <span className={cn('size-0 border-y-4 border-l-8 border-y-transparent', lit ? 'border-l-danger' : 'border-l-border-strong')} />
                </span>
              )}
              <span
                className={cn(
                  'inline-flex h-8 items-center gap-2 rounded-full px-3 text-xs transition-opacity',
                  active ? 'border-2 border-primary bg-primary/10 font-semibold text-fg-title' : 'border-2 border-transparent bg-sunken text-fg-muted',
                  skipped && 'opacity-60',
                )}
                title={breaker ? em.hosts.join(' / ') : undefined}
              >
                <span className={cn('dot', h.dot, active && h.key === 'bad' && 'live')} />
                {labelOf(k)}
                {breaker && (
                  <span className="inline-flex items-center gap-1 tabular-nums text-danger-text"><Zap size={16} />{em.left}s</span>
                )}
              </span>
            </span>
          )
        })}
      </div>
    </div>
  )
}

function FallbackPanel({ summary, loading, error, onRetry, healthByKey, labelOf }) {
  const chains = summary?.fallback_chains || []
  const em = emBreakerState(summary?.eastmoney_breakers || [])
  return (
    <section className="glass-card flex min-w-0 flex-col overflow-hidden">
      <h2 className="px-4 pb-3 pt-4 text-base font-semibold text-fg-title">回退链</h2>
      {error && !summary ? (
        <ErrorRow message={error} onRetry={onRetry} />
      ) : loading && !summary ? (
        <div className="flex flex-col gap-3 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
      ) : chains.length === 0 ? (
        <EmptyRow title="数据不足" />
      ) : (
        <div>{chains.map((c) => <ChainRow key={c.data} c={c} healthByKey={healthByKey} labelOf={labelOf} em={em} />)}</div>
      )}
    </section>
  )
}

// ---------- 最近失败事件 ----------
function EventsPanel({ events, loading, error, onRetry }) {
  const items = events?.items || []
  return (
    <section className="glass-card flex min-w-0 flex-col overflow-hidden">
      <div className="flex items-start justify-between gap-2 px-4 pt-4">
        <div>
          <h2 className="text-base font-semibold text-fg-title">最近失败</h2>
          <p className="text-xs text-fg-subtle">近 7 天</p>
        </div>
      </div>
      {error && !events ? (
        <ErrorRow message={error} onRetry={onRetry} />
      ) : loading && !events ? (
        <div className="flex flex-col gap-3 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-6 w-full" />)}</div>
      ) : items.length === 0 ? (
        <EmptyRow icon={CheckCircle2} title="无失败" />
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-raised">
              <tr className="text-xs text-fg-subtle">
                <th className="whitespace-nowrap p-3 text-left font-medium">时间</th>
                <th className="whitespace-nowrap p-3 text-left font-medium">数据源</th>
                <th className="whitespace-nowrap p-3 text-right font-medium">失败 / 调用</th>
                <th className="whitespace-nowrap p-3 text-left font-medium">错误</th>
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={`${e.source}|${e.minute}`} className="border-t border-border">
                  <td className="whitespace-nowrap p-3 text-xs tabular-nums text-fg-muted">{fmtDateTime(e.at)}</td>
                  <td className="whitespace-nowrap p-3">
                    <span className="text-fg-title">{e.label || e.source}</span>
                  </td>
                  <td className="whitespace-nowrap p-3 text-right tabular-nums">
                    <span className="text-danger-text">{e.fail_count}</span>
                    <span className="text-fg-subtle"> / {e.calls}</span>
                  </td>
                  <td className="max-w-xs truncate p-3 text-xs text-fg-muted" title={e.error}>{e.error || UNKNOWN}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

// ---------- 页面 ----------
export default function DataSourceHealthPage() {
  const [range, setRange] = useState('24h')
  const [metric, setMetric] = useState('rate')
  const [summary, setSummary] = useState(null)
  const [ts, setTs] = useState(null)
  const [events, setEvents] = useState(null)
  const [loading, setLoading] = useState({ summary: true, ts: true, events: true })
  const [errors, setErrors] = useState({})

  const hours = range === '1h' ? 1 : range === '7d' ? 168 : 24

  const run = useCallback(async (key, fn, set) => {
    setLoading((l) => ({ ...l, [key]: true }))
    try {
      const res = await fn()
      if (res?.code === 0) { set(res.data); setErrors((e) => ({ ...e, [key]: '' })) }
      else setErrors((e) => ({ ...e, [key]: res?.message || '加载失败' }))
    } catch (e) {
      setErrors((x) => ({ ...x, [key]: errText(e) }))
    }
    setLoading((l) => ({ ...l, [key]: false }))
  }, [])

  const loadSummary = useCallback(() => run('summary', () => getDsHealthSummary({ hours }), setSummary), [run, hours])
  const loadTs = useCallback(() => run('ts', () => getDsHealthTimeseries({ range }), setTs), [run, range])
  const loadEvents = useCallback(() => run('events', () => getDsHealthEvents({ limit: 50 }), setEvents), [run])
  const loadAll = useCallback(() => { loadSummary(); loadTs(); loadEvents() }, [loadSummary, loadTs, loadEvents])

  // 切换时间范围：清掉旧序列，避免新旧窗口混在一张图上
  const onRange = (v) => { if (v !== range) { setTs(null); setRange(v) } }

  useEffect(() => {
    loadAll()
    const t = setInterval(loadAll, REFRESH_MS)
    return () => clearInterval(t)
  }, [loadAll])

  const sources = useMemo(() => {
    const list = summary?.sources || []
    return [...list].sort((a, b) => SOURCE_ORDER.indexOf(a.key) - SOURCE_ORDER.indexOf(b.key))
  }, [summary])
  const healthByKey = useMemo(() => Object.fromEntries(sources.map((s) => [s.key, healthOf(s)])), [sources])
  const labelOf = useCallback((k) => sources.find((s) => s.key === k)?.label || ts?.series?.find((s) => s.key === k)?.label || k, [sources, ts])

  const anyLoading = loading.summary || loading.ts || loading.events

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary-text"><Activity size={16} /></span>
          <div>
            <h1 className="text-2xl font-semibold text-fg-title">数据源健康度</h1>
            {summary?.generated_at && <p className="text-xs tabular-nums text-fg-subtle">更新于 {fmtClock(summary.generated_at)}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={loadAll} disabled={anyLoading} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm disabled:opacity-60">
            <RefreshCw size={16} className={anyLoading ? 'animate-spin' : ''} /> 刷新
          </button>
        </div>
      </div>

      {summary?.db_ok === false && (
        <div className="glass-card flex items-center gap-2 px-4 py-3 text-sm text-warning-text">
          <AlertTriangle size={16} className="shrink-0" /> 历史统计读取失败，仅显示本进程内存数据
        </div>
      )}

      {errors.summary && !summary ? (
        <div className="glass-card"><ErrorRow message={`健康度加载失败：${errors.summary}`} onRetry={loadSummary} /></div>
      ) : (
        <div className="rise-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
          {loading.summary && !summary
            ? SOURCE_ORDER.map((k) => <PillSkeleton key={k} />)
            : sources.map((s) => <SourcePill key={s.key} s={s} />)}
        </div>
      )}

      <TrendPanel
        range={range}
        setRange={onRange}
        metric={metric}
        setMetric={setMetric}
        ts={ts}
        loading={loading.ts}
        error={errors.ts && !ts ? errors.ts : ''}
        onRetry={loadTs}
        labelOf={labelOf}
      />

      <FallbackPanel summary={summary} loading={loading.summary} error={errors.summary} onRetry={loadSummary} healthByKey={healthByKey} labelOf={labelOf} />
      <EventsPanel events={events} loading={loading.events} error={errors.events} onRetry={loadEvents} />

      {summary && (
        <p className="flex items-start gap-1 text-xs text-fg-subtle">
          <Info size={16} className="shrink-0" />
          <span>
            数据来源：后端对外请求埋点 · P95 取直方图桶上界
            {summary.dropped_events > 0 && ` · 埋点队列溢出丢弃 ${summary.dropped_events} 条，统计偏少`}
          </span>
        </p>
      )}
    </div>
  )
}
