// v2.9 每日盘后复盘：左侧按日期列表，右侧当日详情（情绪温度 / 涨跌家数 / 指数 / 涨停炸板 / 龙虎榜 / 策略信号 / AI 结论）。
// 文案规矩：不写句子，只留标签、数字、单位和「未知」；状态与占比用颜色、圆点、条形表达。
// 数据全部来自后端落库的复盘记录；后端没取到的字段为 null，这里一律显示「未知」，前端不补任何数字。
import { useState, useEffect, useCallback } from 'react'
import { NotebookPen, RefreshCw, Download, ChevronLeft, ChevronRight, Play, AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import useStore from '../store/useStore'
import { getDailyReviewList, getDailyReviewDetail, exportDailyReviewMarkdown, runDailyReview } from '../services/api'
import { Skeleton } from '../components/ui/skeleton'
import { cn } from '../lib/utils'

const UNKNOWN = '未知'
const PAGE_SIZE = 30

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const int = (v) => (isNum(v) ? String(v) : UNKNOWN)
const pct = (v) => (isNum(v) ? `${v > 0 ? '+' : ''}${v.toFixed(2)}%` : UNKNOWN)
const rate = (v) => (isNum(v) ? `${v.toFixed(1)}%` : UNKNOWN)
const yi = (yuan) => (isNum(yuan) ? `${(yuan / 1e8).toFixed(2)}亿` : UNKNOWN)
const tone = (v) => (!isNum(v) ? 'text-fg-subtle' : v > 0 ? 'text-up' : v < 0 ? 'text-down' : 'text-fg-title')
const errText = (e) => e?.response?.data?.message || e?.message || '加载失败'
const weekday = (d) => (d ? '日一二三四五六'[new Date(`${d}T00:00:00`).getDay()] : '')

// 情绪温度：数值 → 色（A 股习惯：热为红、冷为绿）
const scoreTone = (s) => (!isNum(s) ? 'text-fg-subtle' : s >= 60 ? 'text-up' : s < 40 ? 'text-down' : 'text-warn')
const scoreBg = (s) => (!isNum(s) ? 'bg-sunken' : s >= 60 ? 'bg-up' : s < 40 ? 'bg-down' : 'bg-warn')

function Panel({ title, children, className, missing }) {
  return (
    <section className={cn('glass-card p-4', className)}>
      <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-fg-title">
        {title}
      </h2>
      {children}
    </section>
  )
}

function Stat({ label, value, className }) {
  return (
    <div className="card-pop px-3 py-2">
      <p className="text-xs text-fg-subtle">{label}</p>
      <p className={cn('mt-1 text-xl font-semibold tabular-nums', value === UNKNOWN ? 'text-fg-subtle' : 'text-fg-title', className)}>{value}</p>
    </div>
  )
}

function Unknown() {
  return <p className="py-4 text-center text-sm text-fg-subtle">{UNKNOWN}</p>
}

// ---------- 列表 ----------
function ListRow({ r, active, onClick }) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      className={cn('flex w-full items-center gap-3 border-t border-border px-4 py-3 text-left transition-colors first:border-t-0 hover:bg-sunken', active && 'bg-primary/10')}
    >
      <span className={cn('dot', scoreTone(r.score))} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium tabular-nums text-fg-title">{r.trade_date} <span className="text-xs font-normal text-fg-subtle">周{weekday(r.trade_date)}</span></span>
        <span className="mt-1 flex items-center gap-3 text-xs tabular-nums text-fg-muted">
          <span>涨停 {int(r.limit_up)}</span>
          <span>炸板 {int(r.broken)}</span>
          <span>{isNum(r.highest_board) ? `${r.highest_board}板` : `最高 ${UNKNOWN}`}</span>
        </span>
      </span>
      <span className="flex flex-col items-end">
        <span className={cn('text-base font-semibold tabular-nums', scoreTone(r.score))}>{isNum(r.score) ? r.score.toFixed(0) : UNKNOWN}</span>
        {r.missing_count > 0 && <span className="text-xs text-fg-subtle">{UNKNOWN} {r.missing_count}</span>}
      </span>
    </button>
  )
}

function ListSkeleton() {
  return Array.from({ length: 6 }).map((_, i) => (
    <div key={i} className="flex items-center gap-3 border-t border-border px-4 py-3 first:border-t-0">
      <Skeleton className="size-2 rounded-full" />
      <div className="flex-1 space-y-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-4 w-32" /></div>
      <Skeleton className="h-6 w-8" />
    </div>
  ))
}

// ---------- 详情各块 ----------
function ScorePanel({ d }) {
  const b = d.breadth
  const up = b?.up_count
  const down = b?.down_count
  const flat = b?.flat_count
  const total = (up || 0) + (down || 0) + (flat || 0)
  return (
    <Panel title="情绪温度">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex items-baseline gap-2">
          <span className={cn('text-3xl font-semibold tabular-nums', scoreTone(d.score))}>{isNum(d.score) ? d.score.toFixed(1) : UNKNOWN}</span>
          {d.score_label && <span className={cn('text-sm font-medium', scoreTone(d.score))}>{d.score_label}</span>}
        </div>
        <div className="min-w-48 flex-1">
          <div className="relative h-2 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`情绪温度 ${isNum(d.score) ? d.score.toFixed(1) : UNKNOWN}`}>
            {isNum(d.score) && <span className={cn('absolute inset-y-0 left-0 rounded-full', scoreBg(d.score))} style={{ width: `${d.score}%` }} />}
          </div>
          <div className="mt-1 flex justify-between text-xs tabular-nums text-fg-subtle"><span>0</span><span>50</span><span>100</span></div>
        </div>
      </div>

      <div className="mt-4">
        <div className="flex h-2 overflow-hidden rounded-full bg-sunken" role="img" aria-label={`上涨 ${int(up)} 平盘 ${int(flat)} 下跌 ${int(down)}`}>
          {total > 0 && (
            <>
              <span className="bg-up" style={{ width: `${((up || 0) / total) * 100}%` }} />
              <span className="bg-fg-subtle/40" style={{ width: `${((flat || 0) / total) * 100}%` }} />
              <span className="bg-down" style={{ width: `${((down || 0) / total) * 100}%` }} />
            </>
          )}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-3 text-sm tabular-nums sm:grid-cols-4">
          <span className="text-fg-muted">上涨 <b className={cn('font-semibold', isNum(up) ? 'text-up' : 'text-fg-subtle')}>{int(up)}</b></span>
          <span className="text-fg-muted">下跌 <b className={cn('font-semibold', isNum(down) ? 'text-down' : 'text-fg-subtle')}>{int(down)}</b></span>
          <span className="text-fg-muted">平盘 <b className={cn('font-semibold', isNum(flat) ? 'text-fg-title' : 'text-fg-subtle')}>{int(flat)}</b></span>
          <span className="text-fg-muted">成交 <b className={cn('font-semibold', isNum(b?.amount_yi) ? 'text-fg-title' : 'text-fg-subtle')}>{isNum(b?.amount_yi) ? `${b.amount_yi.toFixed(0)}亿` : UNKNOWN}</b></span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {d.indices?.length ? d.indices.map((ix) => (
          <div key={ix.code} className="card-pop px-3 py-2">
            <p className="text-xs text-fg-subtle">{ix.name}</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-fg-title">{isNum(ix.close) ? ix.close.toFixed(2) : UNKNOWN}</p>
            <p className={cn('text-xs font-medium tabular-nums', tone(ix.change_pct))}>{pct(ix.change_pct)}</p>
          </div>
        )) : (
          <div className="card-pop col-span-full px-3 py-2 text-sm text-fg-subtle">指数 {UNKNOWN}</div>
        )}
      </div>
    </Panel>
  )
}

function StockChip({ s, broken }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs', broken ? 'bg-sunken text-fg-muted' : 'bg-up/10 text-fg-title')}>
      <span className="font-medium">{s.name || s.code}</span>
      {s.tag && <span className="text-fg-subtle">{s.tag}</span>}
    </span>
  )
}

function LimitsPanel({ l }) {
  if (!l) return <Panel title="涨停 · 炸板" missing><Unknown /></Panel>
  return (
    <Panel title="涨停 · 炸板">
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
        <Stat label="涨停" value={int(l.limit_up)} className="text-up" />
        <Stat label="跌停" value={int(l.limit_down)} className="text-down" />
        <Stat label="炸板" value={int(l.broken)} />
        <Stat label="炸板率" value={rate(l.broken_rate)} />
        <Stat label="最高连板" value={l.highest_board ? `${l.highest_board}板` : UNKNOWN} />
      </div>
      {l.top_tags?.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {l.top_tags.map((t) => (
            <span key={t.name} className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs text-primary-text">
              {t.name}<b className="tabular-nums">{t.count}</b>
            </span>
          ))}
        </div>
      )}
      {l.ladder?.length > 0 && (
        <div className="mt-4 space-y-2">
          {l.ladder.map((lv) => (
            <div key={lv.level} className="flex items-start gap-3">
              <span className={cn('flex h-6 min-w-12 px-2 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums', lv.level >= 3 ? 'bg-up text-on-color' : 'bg-up/10 text-up')}>{lv.level}板</span>
              <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                {lv.stocks.map((s) => <StockChip key={s.code} s={s} />)}
              </div>
            </div>
          ))}
        </div>
      )}
      {l.broken_list?.length > 0 && (
        <div className="mt-4 flex items-start gap-3">
          <span className="flex h-6 min-w-12 px-2 shrink-0 items-center justify-center rounded-full bg-sunken text-xs font-semibold text-fg-muted">炸板</span>
          <div className="flex min-w-0 flex-1 flex-wrap gap-2">
            {l.broken_list.map((s) => <StockChip key={s.code} s={s} broken />)}
          </div>
        </div>
      )}
    </Panel>
  )
}

function DragonList({ title, rows }) {
  if (!rows?.length) return null
  return (
    <div className="min-w-0">
      <p className="mb-2 text-xs text-fg-subtle">{title}</p>
      <ul className="space-y-1">
        {rows.map((s) => (
          <li key={s.code} className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate"><span className="font-medium text-fg-title">{s.name}</span><span className="ml-1 text-xs text-fg-subtle">{s.code}</span></span>
            <span className="flex shrink-0 items-center gap-3 tabular-nums">
              <span className={cn('text-xs', tone(s.pct_change))}>{pct(s.pct_change)}</span>
              <span className={cn('w-20 text-right font-medium', tone(s.net_amount))}>{yi(s.net_amount)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function DragonPanel({ dr }) {
  if (!dr) return <Panel title="龙虎榜" missing><Unknown /></Panel>
  const maxSeat = Math.max(1, ...(dr.hot_money_top || []).map((s) => s.net_buy))
  return (
    <Panel title="龙虎榜">
      <div className="grid grid-cols-3 gap-3">
        <Stat label="上榜" value={int(dr.stock_count)} />
        <Stat label="净买入" value={yi(dr.net_amount)} className={tone(dr.net_amount)} />
        <Stat label="机构净买入" value={yi(dr.inst_net_buy)} className={tone(dr.inst_net_buy)} />
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <DragonList title="净买入" rows={dr.top_buy} />
        <DragonList title="净卖出" rows={dr.top_sell} />
      </div>
      {dr.hot_money_top?.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs text-fg-subtle">游资</p>
          <ul className="space-y-2">
            {dr.hot_money_top.map((s) => (
              <li key={s.name} className="flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 truncate font-medium text-fg-title">{s.name}</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken" aria-hidden>
                  <span className="block h-full rounded-full bg-up" style={{ width: `${(s.net_buy / maxSeat) * 100}%` }} />
                </span>
                <span className="w-20 shrink-0 text-right tabular-nums text-up">{yi(s.net_buy)}</span>
                <span className="w-12 shrink-0 text-right text-xs tabular-nums text-fg-subtle">{s.stocks}只</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}

const SOURCE_LABEL = { ai_stock_pick: '隔夜套利', jince_compass: '金策罗盘', ai_decision: 'AI买卖决策' }

function SignalsPanel({ s }) {
  if (!s) return <Panel title="策略信号" missing><Unknown /></Panel>
  return (
    <Panel title="策略信号">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="新信号" value={int(s.new_signals)} />
        <Stat label="T+1 结算" value={int(s.settled)} />
        <Stat label="命中" value={int(s.hits)} />
        <Stat label="命中率" value={rate(s.hit_rate)} />
      </div>
      {s.strategies?.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full whitespace-nowrap text-sm">
            <thead>
              <tr className="text-xs text-fg-subtle">
                <th className="p-2 text-left font-medium">策略</th>
                <th className="p-2 text-left font-medium">来源</th>
                <th className="p-2 text-right font-medium">新信号</th>
                <th className="p-2 text-right font-medium">T+1 结算</th>
                <th className="p-2 text-right font-medium">命中率</th>
                <th className="p-2 text-right font-medium">T+1 均收益</th>
              </tr>
            </thead>
            <tbody>
              {s.strategies.map((st) => (
                <tr key={`${st.source}|${st.strategy_key}`} className="border-t border-border">
                  <td className="p-2 font-medium text-fg-title">{st.strategy_name || st.strategy_key}</td>
                  <td className="p-2 text-xs text-fg-muted">{SOURCE_LABEL[st.source] || st.source}</td>
                  <td className="p-2 text-right tabular-nums">{st.new_signals}</td>
                  <td className="p-2 text-right tabular-nums">{st.settled}</td>
                  <td className={cn('p-2 text-right tabular-nums', isNum(st.hit_rate) ? 'text-fg-title' : 'text-fg-subtle')}>{rate(st.hit_rate)}</td>
                  <td className={cn('p-2 text-right tabular-nums', tone(st.avg_ret))}>{pct(st.avg_ret)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function AIPanel({ ai }) {
  const text = ai?.text
  return (
    <Panel title="AI 结论" missing={!text}>
      {text ? <p className="whitespace-pre-line text-sm leading-7 text-fg">{text}</p> : <Unknown />}
    </Panel>
  )
}

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="glass-card space-y-3 p-4">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ))}
    </div>
  )
}

// ---------- 页面 ----------
export default function DailyReviewPage() {
  const { user } = useStore()
  const isAdmin = user?.role === 'admin'
  const [items, setItems] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState('')
  const [date, setDate] = useState('')
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [running, setRunning] = useState(false)
  const [mobileDetail, setMobileDetail] = useState(false)

  const loadList = useCallback(async () => {
    setListLoading(true)
    setListError('')
    try {
      const r = await getDailyReviewList({ page, page_size: PAGE_SIZE })
      if (r?.code === 0) {
        const list = Array.isArray(r.data?.items) ? r.data.items : []
        setItems(list)
        setTotal(Number(r.data?.total) || 0)
        setDate((cur) => (cur && list.some((x) => x.trade_date === cur) ? cur : cur || list[0]?.trade_date || ''))
      } else setListError(r?.message || '加载失败')
    } catch (e) {
      setListError(errText(e))
    } finally {
      setListLoading(false)
    }
  }, [page])

  const loadDetail = useCallback(async (d) => {
    if (!d) { setDetail(null); return }
    setDetailLoading(true)
    setDetailError('')
    try {
      const r = await getDailyReviewDetail(d)
      if (r?.code === 0) setDetail(r.data)
      else setDetailError(r?.message || '加载失败')
    } catch (e) {
      setDetail(null)
      setDetailError(errText(e))
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => { loadList() }, [loadList])
  useEffect(() => { loadDetail(date) }, [date, loadDetail])

  const pick = (d) => { setDate(d); setMobileDetail(true) }

  const onExport = async () => {
    if (!detail) return
    setExporting(true)
    try {
      const blob = await exportDailyReviewMarkdown(detail.trade_date)
      const url = URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob], { type: 'text/markdown' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `盘后复盘_${detail.trade_date}.md`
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

  const onRun = async () => {
    setRunning(true)
    try {
      const r = await runDailyReview(date || undefined)
      if (r?.code === 0) {
        toast.success(`${r.data?.trade_date || ''} 已生成`)
        if (r.data?.trade_date) setDate(r.data.trade_date)
        await loadList()
        if (r.data?.trade_date === date) loadDetail(date)
      } else toast.error(r?.message || '生成失败')
    } catch (e) {
      toast.error(e?.response?.status === 403 ? '需要管理员权限' : errText(e))
    } finally {
      setRunning(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary-text"><NotebookPen size={16} /></span>
          <h1 className="text-2xl font-semibold">盘后复盘</h1>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button onClick={onRun} disabled={running} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm disabled:opacity-60">
              <Play size={16} className={running ? 'animate-pulse' : ''} /> {running ? '生成中' : '生成'}
            </button>
          )}
          <button onClick={onExport} disabled={!detail || exporting} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm disabled:opacity-60">
            <Download size={16} /> {exporting ? '导出中' : 'Markdown'}
          </button>
          <button onClick={() => { loadList(); loadDetail(date) }} disabled={listLoading} aria-label="刷新" className="btn-default press flex size-9 items-center justify-center rounded-full disabled:opacity-60">
            <RefreshCw size={16} className={listLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* 列表 */}
        <aside className={cn('glass-card overflow-hidden lg:col-span-4 xl:col-span-3', mobileDetail && 'hidden lg:block')}>
          <div className="max-h-[calc(100vh-200px)] overflow-y-auto">
            {listLoading && items.length === 0 ? <ListSkeleton /> : listError ? (
              <div className="flex flex-col items-center gap-2 p-8 text-sm text-danger-text"><AlertTriangle size={24} />{listError}</div>
            ) : items.length === 0 ? (
              <p className="p-8 text-center text-sm text-fg-subtle">暂无复盘</p>
            ) : items.map((r) => (
              <ListRow key={r.trade_date} r={r} active={r.trade_date === date} onClick={() => pick(r.trade_date)} />
            ))}
          </div>
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-end gap-2 border-t border-border p-2 text-xs tabular-nums text-fg-subtle">
              <span>{page} / {totalPages}</span>
              <button aria-label="上一页" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="press flex size-8 items-center justify-center rounded-full hover:bg-sunken disabled:opacity-40"><ChevronLeft size={16} /></button>
              <button aria-label="下一页" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="press flex size-8 items-center justify-center rounded-full hover:bg-sunken disabled:opacity-40"><ChevronRight size={16} /></button>
            </div>
          )}
        </aside>

        {/* 详情 */}
        <div className={cn('min-w-0 space-y-4 lg:col-span-8 xl:col-span-9', !mobileDetail && 'hidden lg:block')}>
          <div className="flex items-center gap-2 lg:hidden">
            <button onClick={() => setMobileDetail(false)} aria-label="返回列表" className="press flex size-8 items-center justify-center rounded-full hover:bg-sunken"><ChevronLeft size={16} /></button>
            <span className="text-base font-semibold tabular-nums">{date}</span>
          </div>
          {!date ? (
            <div className="glass-card p-8 text-center text-sm text-fg-subtle">暂无复盘</div>
          ) : detailLoading && !detail ? <DetailSkeleton /> : detailError ? (
            <div className="glass-card flex flex-col items-center gap-2 p-8 text-sm text-danger-text"><AlertTriangle size={24} />{detailError}</div>
          ) : detail ? (
            <>
              <div className="hidden items-baseline gap-3 lg:flex">
                <span className="text-xl font-semibold tabular-nums text-fg-title">{detail.trade_date}</span>
                <span className="text-sm text-fg-subtle">周{weekday(detail.trade_date)}</span>
              </div>
              <ScorePanel d={detail} />
              <AIPanel ai={detail.ai} />
              <LimitsPanel l={detail.limits} />
              <DragonPanel dr={detail.dragon} />
              <SignalsPanel s={detail.signals} />
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
