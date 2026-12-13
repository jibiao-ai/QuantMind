import { useState, useEffect, useCallback } from 'react'
import { getAuditLogs } from '../services/api'
import { a } from '../lib/colors'
import { Shield, ChevronLeft, ChevronRight, RefreshCw, Search, X } from 'lucide-react'
import Select from '../components/ui/select'
import { Dots } from '../components/ui/switch'
import { cn } from '../lib/utils'

const PAGE_SIZE = 20
const MODULE_LABELS = { login: '登录', agent: '智能体', market: '行情', strategy: '策略', data: '数据', admin: '管理', audit: '审计', other: '其他' }
const MODULE_COLORS = {
  login: 'rgb(var(--blue-500))', agent: 'rgb(var(--primary))', market: 'rgb(var(--red-500))', strategy: 'rgb(var(--amber-500))',
  data: 'rgb(var(--green-500))', admin: 'rgb(var(--pink-500))', audit: 'rgb(var(--cyan-500))', other: 'rgb(var(--gray-500))',
}
const ACTION_LABELS = { create: '新增', read: '查看', update: '修改', delete: '删除', query: '查询', execute: '执行', login: '登录' }
const MODULE_OPTIONS = [{ value: '', label: '全部模块' }, ...Object.entries(MODULE_LABELS).map(([value, label]) => ({ value, label }))]
const STATUS_OPTIONS = [{ value: '', label: '全部状态' }, { value: 'success', label: '成功' }, { value: 'failed', label: '失败' }]

const fmtTime = (t) => {
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}
const isOk = (s) => s === 'success'

function ModuleTag({ module }) {
  const color = MODULE_COLORS[module] || MODULE_COLORS.other
  return (
    <span className="inline-flex h-6 items-center rounded-full px-2 text-xs font-medium" style={{ background: a(color, 0.12), color }}>
      {MODULE_LABELS[module] || module || '-'}
    </span>
  )
}

function StatusTag({ status }) {
  const ok = isOk(status)
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium', ok ? 'text-success-text' : 'text-danger-text')}>
      <span className="dot" /> {ok ? '成功' : '失败'}
    </span>
  )
}

export default function AuditLogPage() {
  const [logs, setLogs] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [module, setModule] = useState('')
  const [status, setStatus] = useState('')
  const [keyword, setKeyword] = useState('')
  const [username, setUsername] = useState('') // 防抖后的查询值
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // 用户名输入防抖 400ms
  useEffect(() => {
    const t = setTimeout(() => { setUsername(keyword.trim()); setPage(1) }, 400)
    return () => clearTimeout(t)
  }, [keyword])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await getAuditLogs({ page, page_size: PAGE_SIZE, module: module || undefined, username: username || undefined })
      if (res?.code === 0) {
        setLogs(Array.isArray(res.data?.items) ? res.data.items : [])
        setTotal(Number(res.data?.total) || 0)
      } else {
        setError(res?.message || '加载失败')
      }
    } catch (e) {
      setError(e?.response?.status === 403 ? '仅管理员可查看审计日志' : (e?.response?.data?.message || '网络异常，加载失败'))
    } finally {
      setLoading(false)
    }
  }, [page, module, username])

  useEffect(() => { load() }, [load])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  // 状态筛选后端暂不支持，前端对当前页过滤
  const rows = status ? logs.filter((l) => (status === 'success' ? isOk(l.status) : !isOk(l.status))) : logs
  const failCount = logs.filter((l) => !isOk(l.status)).length
  const avgMs = logs.length ? Math.round(logs.reduce((s, l) => s + (Number(l.duration) || 0), 0) / logs.length) : 0

  return (
    <div className="space-y-4 p-4">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary-text"><Shield size={16} /></span>
          <div>
            <h1 className="text-2xl font-semibold">审计日志</h1>
            <p className="text-xs text-fg-subtle">用户登录 · 智能体调用 · 数据访问 · 策略执行 · 全链路审计</p>
          </div>
        </div>
        <button onClick={load} disabled={loading} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm disabled:opacity-60">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> 刷新
        </button>
      </div>

      {/* 统计 */}
      <div className="rise-stagger grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: '记录总数', value: total, tone: 'text-fg-title' },
          { label: '本页失败', value: failCount, tone: failCount ? 'text-danger-text' : 'text-fg-title' },
          { label: '本页平均耗时', value: `${avgMs}ms`, tone: 'text-fg-title' },
          { label: '当前页', value: `${page} / ${totalPages}`, tone: 'text-fg-title' },
        ].map((s) => (
          <div key={s.label} className="glass-card px-4 py-3">
            <p className="text-xs text-fg-subtle">{s.label}</p>
            <p className={cn('mt-1 text-xl font-semibold tabular-nums', s.tone)}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* 筛选 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-56">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索用户名"
            className="field !pl-10 !pr-9"
          />
          {keyword && (
            <button onClick={() => setKeyword('')} aria-label="清除" className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-fg-subtle hover:bg-sunken">
              <X size={16} />
            </button>
          )}
        </div>
        <Select ariaLabel="模块" value={module} onChange={(v) => { setModule(v); setPage(1) }} options={MODULE_OPTIONS} className="!w-36" />
        <Select ariaLabel="状态" value={status} onChange={setStatus} options={STATUS_OPTIONS} className="!w-32" />
      </div>

      {/* 列表 */}
      <div className="glass-card overflow-hidden">
        {error ? (
          <div className="p-8 text-center text-sm text-danger-text">{error}</div>
        ) : (
          <>
            {/* 桌面表格 */}
            <div className="mobile-hidden overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-fg-subtle">
                    <th className="p-3 text-left font-medium">时间</th>
                    <th className="p-3 text-left font-medium">用户</th>
                    <th className="p-3 text-center font-medium">模块</th>
                    <th className="p-3 text-center font-medium">操作</th>
                    <th className="p-3 text-left font-medium">目标</th>
                    <th className="p-3 text-left font-medium">详情</th>
                    <th className="p-3 text-center font-medium">状态</th>
                    <th className="p-3 text-right font-medium">耗时</th>
                    <th className="p-3 text-right font-medium">IP</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((log, i) => (
                    <tr key={log.id ?? i} className="transition-colors" style={{ borderTop: '1px solid var(--g-line)' }}>
                      <td className="whitespace-nowrap p-3 text-xs tabular-nums text-fg-muted">{fmtTime(log.created_at)}</td>
                      <td className="p-3 text-xs font-medium">{log.username || '-'}</td>
                      <td className="p-3 text-center"><ModuleTag module={log.module} /></td>
                      <td className="p-3 text-center text-xs text-fg-muted">{ACTION_LABELS[log.action] || log.action || '-'}</td>
                      <td className="max-w-[160px] truncate p-3 font-mono text-xs text-fg-muted" title={log.target}>{log.target || '-'}</td>
                      <td className="max-w-[240px] truncate p-3 text-xs text-fg-subtle" title={log.detail}>{log.detail || '-'}</td>
                      <td className="p-3 text-center"><StatusTag status={log.status} /></td>
                      <td className="p-3 text-right text-xs tabular-nums text-fg-subtle">{Number(log.duration) || 0}ms</td>
                      <td className="p-3 text-right font-mono text-xs text-fg-subtle">{log.ip || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 手机卡片列表 */}
            <div className="hidden divide-y max-md:block" style={{ borderColor: 'var(--g-line)' }}>
              {rows.map((log, i) => (
                <div key={log.id ?? i} className="space-y-2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <ModuleTag module={log.module} />
                      <span className="truncate text-sm font-medium">{log.username || '-'}</span>
                    </div>
                    <StatusTag status={log.status} />
                  </div>
                  <p className="truncate font-mono text-xs text-fg-muted">{ACTION_LABELS[log.action] || log.action} · {log.target || '-'}</p>
                  <div className="flex justify-between text-xs tabular-nums text-fg-subtle">
                    <span>{fmtTime(log.created_at)}</span>
                    <span>{Number(log.duration) || 0}ms · {log.ip || '-'}</span>
                  </div>
                </div>
              ))}
            </div>

            {loading && rows.length === 0 && <div className="flex justify-center p-8 text-primary"><Dots /></div>}
            {!loading && rows.length === 0 && <div className="p-8 text-center text-sm text-fg-subtle">暂无审计日志</div>}
          </>
        )}
      </div>

      {/* 分页 */}
      <div className="flex items-center justify-between">
        <p className="text-xs text-fg-subtle">共 {total} 条记录</p>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1 || loading} aria-label="上一页"
            className="btn-default press flex size-8 items-center justify-center rounded-full disabled:opacity-40"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="text-xs tabular-nums text-fg-muted">第 {page} / {totalPages} 页</span>
          <button
            onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page >= totalPages || loading} aria-label="下一页"
            className="btn-default press flex size-8 items-center justify-center rounded-full disabled:opacity-40"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </div>
  )
}
