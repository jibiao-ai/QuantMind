// v2.8 策略表现：真实信号的 T+1/T+3/T+5 胜率与收益统计
// 数据来源：隔夜套利八步筛选、金策罗盘日线信号、AI 买卖决策（买入/卖出类建议）。
// 任何指标取不到（未回填 / 行情缺失）一律显示「未知」，页面不生成任何演示数据。
import { useState, useEffect, useCallback } from 'react'
import { BarChart3, RefreshCw, Download, ChevronLeft, ChevronRight } from 'lucide-react'
import toast from 'react-hot-toast'
import useStore from '../store/useStore'
import { getSignalPerfSummary, getSignalPerfSignals, exportSignalPerfCSV, runSignalPerfBackfill } from '../services/api'
import Select from '../components/ui/select'
import Segmented from '../components/ui/segmented'
import { Dots } from '../components/ui/switch'
import { cn } from '../lib/utils'

const PAGE_SIZE = 30
const UNKNOWN = '未知'

const SOURCE_OPTIONS = [
  { value: '', label: '全部来源' },
  { value: 'ai_stock_pick', label: '隔夜套利' },
  { value: 'jince_compass', label: '金策罗盘' },
  { value: 'ai_decision', label: 'AI买卖决策' },
]
const SOURCE_LABEL = Object.fromEntries(SOURCE_OPTIONS.filter((o) => o.value).map((o) => [o.value, o.label]))
const STATUS_LABEL = { pending: '待回填', partial: '部分回填', done: '已完成', unknown: '未知' }
const HORIZONS = [
  { value: '1', label: 'T+1' },
  { value: '3', label: 'T+3' },
  { value: '5', label: 'T+5' },
]
const RANGES = [
  { value: '30', label: '近30天' },
  { value: '90', label: '近90天' },
  { value: '365', label: '近一年' },
  { value: 'custom', label: '自定义' },
]

const ymd = (d) => {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d) }

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const pct = (v) => (isNum(v) ? `${v > 0 ? '+' : ''}${v.toFixed(2)}%` : UNKNOWN)
const rate = (v) => (isNum(v) ? `${v.toFixed(1)}%` : UNKNOWN)
const price = (v) => (isNum(v) ? v.toFixed(2) : UNKNOWN)
// A 股习惯：红涨绿跌
const tone = (v) => (!isNum(v) ? 'text-fg-subtle' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-fg-title')

function Metric({ label, value, className, hint }) {
  return (
    <div className="glass-card px-4 py-3">
      <p className="text-xs text-fg-subtle">{label}</p>
      <p className={cn('mt-1 text-xl font-semibold tabular-nums', className)}>{value}</p>
      {hint && <p className="mt-1 text-xs text-fg-subtle">{hint}</p>}
    </div>
  )
}

export default function SignalPerfPage() {
  const { user } = useStore()
  const isAdmin = user?.role === 'admin'
  const [range, setRange] = useState('90')
  const [start, setStart] = useState(daysAgo(90))
  const [end, setEnd] = useState(ymd(new Date()))
  const [source, setSource] = useState('')
  const [horizon, setHorizon] = useState('1')
  const [strategy, setStrategy] = useState('')
  const [summary, setSummary] = useState(null)
  const [signals, setSignals] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)

  const onRange = (v) => {
    setRange(v)
    if (v !== 'custom') { setStart(daysAgo(Number(v))); setEnd(ymd(new Date())) }
    setPage(1)
  }

  const filters = useCallback(() => ({
    start: start || undefined, end: end || undefined,
    source: source || undefined, strategy: strategy || undefined,
  }), [start, end, source, strategy])

  const load = useCallback(async () => {
    if (start && end && start > end) { setError('开始日期不能晚于结束日期'); return }
    setLoading(true)
    setError('')
    try {
      const f = filters()
      const [s, l] = await Promise.all([
        getSignalPerfSummary({ start: f.start, end: f.end, source: f.source }),
        getSignalPerfSignals({ ...f, page, page_size: PAGE_SIZE }),
      ])
      if (s?.code === 0) setSummary(s.data)
      else setError(s?.message || '加载失败')
      if (l?.code === 0) {
        setSignals(Array.isArray(l.data?.items) ? l.data.items : [])
        setTotal(Number(l.data?.total) || 0)
      }
    } catch (e) {
      setError(e?.response?.data?.message || '网络异常，加载失败')
    } finally {
      setLoading(false)
    }
  }, [filters, page, start, end])

  useEffect(() => { load() }, [load])

  const onExport = async () => {
    setExporting(true)
    try {
      const blob = await exportSignalPerfCSV(filters())
      const url = URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob], { type: 'text/csv' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `策略表现_${start || '全部'}_${end || '至今'}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      toast.error('导出失败')
    } finally {
      setExporting(false)
    }
  }

  const onBackfill = async () => {
    try {
      const r = await runSignalPerfBackfill()
      if (r?.code === 0) toast.success('回填任务已提交，稍后点刷新查看')
      else toast.error(r?.message || '提交失败')
    } catch (e) {
      toast.error(e?.response?.status === 403 ? '仅管理员可手动回填' : '提交失败')
    }
  }

  const stats = summary?.strategies || []
  const h = horizon
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const strategyOptions = [{ value: '', label: '全部策略' }, ...stats.map((s) => ({ value: s.strategy_key, label: s.strategy_name }))]

  // 顶部汇总：按样本数加权（只用有回填数据的样本）
  const agg = stats.reduce((acc, s) => {
    const n = s[`evaluated_t${h}`] || 0
    if (n && isNum(s[`win_rate_t${h}`])) { acc.n += n; acc.win += (s[`win_rate_t${h}`] / 100) * n; acc.ret += s[`avg_ret_t${h}`] * n }
    return acc
  }, { n: 0, win: 0, ret: 0 })

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary-text"><BarChart3 size={16} /></span>
          <div>
            <h1 className="text-2xl font-semibold">策略表现</h1>
            <p className="text-xs text-fg-subtle">真实信号跟踪 · 收盘后回填 T+1/T+3/T+5 · 取不到行情显示「未知」</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button onClick={onBackfill} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm">立即回填</button>
          )}
          <button onClick={onExport} disabled={exporting} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm disabled:opacity-60">
            <Download size={16} /> {exporting ? '导出中' : '导出 CSV'}
          </button>
          <button onClick={load} disabled={loading} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm disabled:opacity-60">
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> 刷新
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Segmented size="md" ariaLabel="时间区间" options={RANGES} value={range} onChange={onRange} />
        {range === 'custom' && (
          <>
            <input type="date" aria-label="开始日期" value={start} max={end || undefined} onChange={(e) => { setStart(e.target.value); setPage(1) }} className="field !w-40" />
            <span className="text-xs text-fg-subtle">至</span>
            <input type="date" aria-label="结束日期" value={end} min={start || undefined} onChange={(e) => { setEnd(e.target.value); setPage(1) }} className="field !w-40" />
          </>
        )}
        <Select ariaLabel="来源" value={source} onChange={(v) => { setSource(v); setStrategy(''); setPage(1) }} options={SOURCE_OPTIONS} className="!w-36" />
        <Segmented size="md" ariaLabel="持有周期" options={HORIZONS} value={horizon} onChange={setHorizon} />
      </div>

      <div className="rise-stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="信号数" value={summary ? summary.total_signals : '-'} className="text-fg-title" hint={summary ? `待回填 ${summary.pending}` : ''} />
        <Metric label={`T+${h} 已评估样本`} value={summary ? agg.n : '-'} className="text-fg-title" />
        <Metric label={`T+${h} 综合胜率`} value={agg.n ? rate((agg.win / agg.n) * 100) : UNKNOWN} className={agg.n ? 'text-fg-title' : 'text-fg-subtle'} />
        <Metric label={`T+${h} 平均收益`} value={agg.n ? pct(agg.ret / agg.n) : UNKNOWN} className={tone(agg.n ? agg.ret / agg.n : null)} />
      </div>

      {error && <div className="glass-card p-4 text-center text-sm text-danger-text">{error}</div>}

      <div className="glass-card overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-4">
          <h2 className="text-base font-semibold">按策略</h2>
          <span className="text-xs text-fg-subtle">点击一行查看该策略的信号明细</span>
        </div>
        {loading && !summary ? (
          <div className="flex h-32 items-center justify-center text-primary"><Dots /></div>
        ) : stats.length === 0 ? (
          <div className="p-8 text-center text-sm text-fg-subtle">该区间内还没有真实信号。运行隔夜套利、金策罗盘或 AI 买卖决策后会自动记录。</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-sm">
              <thead>
                <tr className="text-xs text-fg-subtle">
                  <th className="p-3 text-left font-medium">策略</th>
                  <th className="p-3 text-left font-medium">来源</th>
                  <th className="p-3 text-right font-medium">信号数</th>
                  <th className="p-3 text-right font-medium">已评估</th>
                  <th className="p-3 text-right font-medium">胜率</th>
                  <th className="p-3 text-right font-medium">平均收益</th>
                  <th className="p-3 text-right font-medium">最大回撤</th>
                  <th className="p-3 text-right font-medium">区间</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => {
                  const active = strategy === s.strategy_key
                  return (
                    <tr
                      key={`${s.source}|${s.strategy_key}`}
                      onClick={() => { setStrategy(active ? '' : s.strategy_key); setPage(1) }}
                      className={cn('cursor-pointer border-t border-border transition-colors hover:bg-sunken', active && 'bg-primary/10')}
                    >
                      <td className="p-3 font-medium text-fg-title">{s.strategy_name}</td>
                      <td className="p-3 text-xs text-fg-muted">{SOURCE_LABEL[s.source] || s.source}</td>
                      <td className="p-3 text-right tabular-nums">{s.signal_count}{s.unknown_count ? <span className="ml-1 text-xs text-fg-subtle">({s.unknown_count} 未知)</span> : null}</td>
                      <td className="p-3 text-right tabular-nums text-fg-muted">{s[`evaluated_t${h}`]}</td>
                      <td className={cn('p-3 text-right font-semibold tabular-nums', isNum(s[`win_rate_t${h}`]) ? 'text-fg-title' : 'text-fg-subtle')}>{rate(s[`win_rate_t${h}`])}</td>
                      <td className={cn('p-3 text-right tabular-nums', tone(s[`avg_ret_t${h}`]))}>{pct(s[`avg_ret_t${h}`])}</td>
                      <td className={cn('p-3 text-right tabular-nums', tone(s.max_drawdown))}>{pct(s.max_drawdown)}</td>
                      <td className="p-3 text-right text-xs text-fg-subtle">{s.first_date} ~ {s.last_date}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {summary?.note && <p className="px-4 pb-4 pt-2 text-xs text-fg-subtle">{summary.note}</p>}
      </div>

      <div className="glass-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
          <h2 className="text-base font-semibold">信号明细</h2>
          <Select ariaLabel="策略" size="sm" value={strategy} onChange={(v) => { setStrategy(v); setPage(1) }} options={strategyOptions} className="!w-44" />
        </div>
        {signals.length === 0 ? (
          <div className="p-8 text-center text-sm text-fg-subtle">{loading ? '加载中…' : '暂无信号'}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-sm">
              <thead>
                <tr className="text-xs text-fg-subtle">
                  <th className="p-3 text-left font-medium">日期</th>
                  <th className="p-3 text-left font-medium">策略</th>
                  <th className="p-3 text-left font-medium">股票</th>
                  <th className="p-3 text-center font-medium">方向</th>
                  <th className="p-3 text-right font-medium">评分</th>
                  <th className="p-3 text-right font-medium">触发价</th>
                  <th className="p-3 text-right font-medium">T+1</th>
                  <th className="p-3 text-right font-medium">T+3</th>
                  <th className="p-3 text-right font-medium">T+5</th>
                  <th className="p-3 text-right font-medium">最大回撤</th>
                  <th className="p-3 text-center font-medium">状态</th>
                  <th className="p-3 text-left font-medium">理由</th>
                </tr>
              </thead>
              <tbody>
                {signals.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <td className="p-3 text-xs tabular-nums text-fg-muted">{r.trade_date}</td>
                    <td className="p-3 text-xs">{r.strategy_name}</td>
                    <td className="p-3"><span className="font-medium text-fg-title">{r.name || r.code}</span><span className="ml-1 text-xs text-fg-subtle">{r.code}</span></td>
                    <td className={cn('p-3 text-center text-xs font-medium', r.direction === 'sell' ? 'text-down' : 'text-up')}>{r.direction === 'sell' ? '卖出' : '买入'}</td>
                    <td className="p-3 text-right tabular-nums">{isNum(r.score) ? r.score.toFixed(1) : UNKNOWN}</td>
                    <td className="p-3 text-right tabular-nums">{price(r.trigger_price)}</td>
                    {[1, 3, 5].map((n) => (
                      <td key={n} className="p-3 text-right tabular-nums" title={r[`date_t${n}`] ? `${r[`date_t${n}`]} 收盘 ${price(r[`close_t${n}`])}` : ''}>
                        <span className={tone(r[`ret_t${n}`])}>{pct(r[`ret_t${n}`])}</span>
                      </td>
                    ))}
                    <td className={cn('p-3 text-right tabular-nums', tone(r.max_drawdown))}>{pct(r.max_drawdown)}</td>
                    <td className="p-3 text-center text-xs text-fg-muted" title={r.backfill_note || ''}>{STATUS_LABEL[r.status] || r.status}</td>
                    <td className="max-w-xs truncate p-3 text-xs text-fg-muted" title={r.reason}>{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-end gap-2 p-3 text-xs text-fg-subtle">
          <span>共 {total} 条 · 第 {page} / {totalPages} 页</span>
          <button aria-label="上一页" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="press flex size-8 items-center justify-center rounded-full hover:bg-sunken disabled:opacity-40"><ChevronLeft size={16} /></button>
          <button aria-label="下一页" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="press flex size-8 items-center justify-center rounded-full hover:bg-sunken disabled:opacity-40"><ChevronRight size={16} /></button>
        </div>
      </div>
    </div>
  )
}
