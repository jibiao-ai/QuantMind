// v2.8.0 数据源健康度面板（只读）
// 数据全部来自后端对外请求的真实埋点；窗口内没有调用的源显示「未知」，不做任何估算或填充。
import { useState, useEffect, useCallback } from 'react'
import { Activity, RefreshCw, AlertTriangle, ArrowRight, Info } from 'lucide-react'
import { getDsHealthSummary } from '../services/ds_health_api'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../components/ui/card'
import { Dots } from '../components/ui/switch'
import { cn } from '../lib/utils'

const UNKNOWN = '未知'

const fmtTime = (t) => {
  if (!t) return null
  const d = new Date(t)
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 2000) return null
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

const fmtRate = (r) => (r == null ? UNKNOWN : `${r.toFixed(2)}%`)
const fmtMs = (ms) => {
  if (ms == null) return UNKNOWN
  if (ms < 0) return '>30s'
  return ms >= 1000 ? `≤${(ms / 1000).toFixed(ms % 1000 ? 1 : 0)}s` : `≤${ms}ms`
}

function rateTone(s) {
  if (!s.instrumented || s.success_rate == null) return 'text-muted-foreground'
  if (s.success_rate >= 95) return 'text-success-text'
  if (s.success_rate >= 80) return 'text-warn'
  return 'text-danger-text'
}

function SourceCard({ s, label }) {
  const last = fmtTime(s.last_fail_at)
  return (
    <Card pop className="flex flex-col gap-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-fg-title">{s.label}</span>
        {!s.instrumented ? (
          <span className="text-xs text-muted-foreground">未接入</span>
        ) : s.calls === 0 ? (
          <span className="text-xs text-muted-foreground">{label}内无调用</span>
        ) : (
          <span className="text-xs text-muted-foreground">{s.calls} 次调用</span>
        )}
      </div>
      <div className={cn('text-2xl font-semibold tabular-nums', rateTone(s))}>{fmtRate(s.success_rate)}</div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="flex flex-col">
          <span className="text-muted-foreground">P95 延迟</span>
          <span className="tabular-nums text-foreground">{fmtMs(s.p95_ms)}</span>
        </div>
        <div className="flex flex-col">
          <span className="text-muted-foreground">失败 / 回退</span>
          <span className="tabular-nums text-foreground">{s.instrumented ? `${s.fail_count} / ${s.fallback}` : UNKNOWN}</span>
        </div>
        <div className="col-span-2 flex flex-col">
          <span className="text-muted-foreground">最近失败</span>
          <span className="tabular-nums text-foreground">{s.instrumented ? (last || '无记录') : UNKNOWN}</span>
          {last && s.last_error && <span className="truncate text-muted-foreground" title={s.last_error}>{s.last_error}</span>}
        </div>
      </div>
      <p className="mt-auto text-xs text-muted-foreground">{s.note}</p>
    </Card>
  )
}

export default function DataSourceHealthPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await getDsHealthSummary({ hours: 24 })
      if (res?.code === 0) setData(res.data)
      else setError(res?.message || '加载失败')
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || '加载失败')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [load])

  const labelOf = (key) => data?.sources?.find((s) => s.key === key)?.label || key
  const windowLabel = `最近 ${data?.window_hours || 24} 小时`

  return (
    <div className="flex flex-col gap-4 p-2 md:p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity size={24} className="text-primary" />
          <div>
            <h1 className="text-xl font-semibold text-fg-title">数据源健康度</h1>
            <p className="text-xs text-muted-foreground">
              {windowLabel} · 只读 · 每分钟自动刷新{data?.generated_at && ` · 更新于 ${fmtTime(data.generated_at)}`}
            </p>
          </div>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="press inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm text-fg-muted hover:bg-sunken disabled:opacity-50"
        >
          <RefreshCw size={16} className={cn(loading && 'animate-spin')} /> 刷新
        </button>
      </div>

      {error && (
        <Card className="flex items-center gap-2 p-4 text-sm text-danger-text">
          <AlertTriangle size={16} /> {error}（以下数据为{UNKNOWN}）
        </Card>
      )}

      {loading && !data ? (
        <div className="flex h-64 items-center justify-center text-primary"><Dots /></div>
      ) : data && (
        <>
          {data.db_ok === false && (
            <Card className="flex items-center gap-2 p-4 text-sm text-warn">
              <AlertTriangle size={16} /> 读取历史统计失败，当前只显示本进程内存中尚未落库的数据。
            </Card>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {(data.sources || []).map((s) => <SourceCard key={s.key} s={s} label={windowLabel} />)}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>当前回退顺序</CardTitle>
              <CardDescription>取自代码里的实际调用顺序：前一级失败或无数据时才启用下一级，「回退」次数即下一级被启用的次数。</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {(data.fallback_chains || []).map((c) => (
                <div key={c.data} className="flex flex-col gap-1 rounded-md bg-sunken p-2 md:flex-row md:items-center md:gap-4">
                  <span className="w-40 shrink-0 text-sm font-medium text-foreground">{c.data}</span>
                  <div className="flex flex-wrap items-center gap-1 text-sm">
                    {c.order.map((k, i) => (
                      <span key={k} className="inline-flex items-center gap-1">
                        {i > 0 && <ArrowRight size={16} className="text-muted-foreground" />}
                        <span className="rounded-sm bg-card px-2 py-1 text-xs text-foreground">{labelOf(k)}</span>
                      </span>
                    ))}
                  </div>
                  <span className="text-xs text-muted-foreground md:ml-auto md:text-right">{c.where}</span>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>东方财富熔断状态</CardTitle>
              <CardDescription>同一 host 连续失败 3 次后 60 秒内直接跳过（进程内实时状态）。</CardDescription>
            </CardHeader>
            <CardContent>
              {(data.eastmoney_breakers || []).length === 0 ? (
                <p className="text-sm text-muted-foreground">本进程启动以来尚未调用过东方财富。</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {data.eastmoney_breakers.map((b) => (
                    <span key={b.host} className={cn('rounded-sm px-2 py-1 text-xs', b.open ? 'bg-sunken text-danger-text' : 'bg-sunken text-foreground')}>
                      {b.host}：{b.open ? `熔断中，剩余 ${b.open_seconds_left}s` : `正常（连续失败 ${b.recent_fails}）`}
                    </span>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <p className="flex items-start gap-1 text-xs text-muted-foreground">
            <Info size={16} className="shrink-0" />
            <span>
              {data.note}
              {data.dropped_events > 0 && ` 埋点队列曾满，已丢弃 ${data.dropped_events} 条记录（为不拖慢行情请求），相关统计偏少。`}
            </span>
          </p>
        </>
      )}
    </div>
  )
}
