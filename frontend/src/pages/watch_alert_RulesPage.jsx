import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bell, BellRing, RefreshCw, Trash2, CheckCheck, Play } from 'lucide-react'
import toast from 'react-hot-toast'
import useStore from '../store/useStore'
import Segmented from '../components/ui/segmented'
import { Switch, Dots } from '../components/ui/switch'
import {
  listWatchAlertRules, updateWatchAlertRule, deleteWatchAlertRule, getWatchAlertMeta,
  listWatchAlertNotifications, readWatchAlertNotifications, runWatchAlertScan,
} from '../services/api'

// v2.8 自选股盯盘提醒：规则列表（启停 / 删除）+ 站内通知
const fmt = (t) => {
  if (!t) return '—'
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}
const errMsg = (e, fb) => e?.response?.data?.message || fb

export default function WatchAlertRulesPage() {
  const { user, setCurrentPage } = useStore()
  const [tab, setTab] = useState('rules')
  const [rules, setRules] = useState([])
  const [notes, setNotes] = useState([])
  const [unread, setUnread] = useState(0)
  const [meta, setMeta] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const [r, n, m] = await Promise.allSettled([listWatchAlertRules(), listWatchAlertNotifications({ limit: 100 }), getWatchAlertMeta()])
    if (r.status === 'fulfilled') setRules(Array.isArray(r.value?.data) ? r.value.data : [])
    else toast.error(errMsg(r.reason, '加载规则失败'))
    if (n.status === 'fulfilled') {
      setNotes(Array.isArray(n.value?.data?.items) ? n.value.data.items : [])
      setUnread(Number(n.value?.data?.unread) || 0)
    }
    if (m.status === 'fulfilled') setMeta(m.value?.data || null)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const toggle = async (r) => {
    try {
      await updateWatchAlertRule(r.id, { enabled: !r.enabled })
      setRules((rs) => rs.map((x) => (x.id === r.id ? { ...x, enabled: !r.enabled } : x)))
    } catch (e) { toast.error(errMsg(e, '操作失败')) }
  }
  const remove = async (r) => {
    if (!window.confirm(`删除提醒「${r.name} ${r.description}」？`)) return
    try {
      await deleteWatchAlertRule(r.id)
      setRules((rs) => rs.filter((x) => x.id !== r.id))
      toast.success('已删除')
    } catch (e) { toast.error(errMsg(e, '删除失败')) }
  }
  const readAll = async () => {
    try {
      await readWatchAlertNotifications([])
      setNotes((ns) => ns.map((x) => ({ ...x, is_read: true })))
      setUnread(0)
    } catch (e) { toast.error(errMsg(e, '操作失败')) }
  }
  const scanNow = async () => {
    setBusy(true)
    try {
      const res = await runWatchAlertScan()
      toast.success(`扫描完成，命中 ${res?.data?.hits ?? 0} 条`)
      load()
    } catch (e) { toast.error(errMsg(e, '扫描失败')) }
    setBusy(false)
  }

  const enabledCount = useMemo(() => rules.filter((r) => r.enabled).length, [rules])
  const scanner = meta?.scanner

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary-text"><Bell size={16} /></span>
          <div>
            <h1 className="text-2xl font-semibold">提醒规则</h1>
            <p className="text-xs text-fg-subtle">自选股盯盘 · 交易时段每 {meta?.interval || 60} 秒扫描 · 同一规则每日最多提醒一次</p>
          </div>
        </div>
        <div className="flex gap-2">
          {user?.role === 'admin' && (
            <button onClick={scanNow} disabled={busy} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm disabled:opacity-60">
              <Play size={16} /> 立即扫描
            </button>
          )}
          <button onClick={load} disabled={loading} className="btn-default press flex h-9 items-center gap-2 rounded-full px-4 text-sm disabled:opacity-60">
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> 刷新
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: '规则总数', value: rules.length },
          { label: '启用中', value: enabledCount },
          { label: '未读提醒', value: unread },
          { label: '最近扫描', value: scanner?.last_scan_at ? fmt(scanner.last_scan_at) : '未知' },
        ].map((s) => (
          <div key={s.label} className="glass-card px-4 py-3">
            <p className="text-xs text-fg-subtle">{s.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-fg-title">{s.value}</p>
          </div>
        ))}
      </div>
      {scanner?.last_skipped && <p className="text-xs text-fg-subtle">上一轮跳过：{scanner.last_skipped}（行情缺失或指标未知时不触发）</p>}

      <Segmented
        size="md"
        ariaLabel="提醒"
        value={tab}
        onChange={setTab}
        options={[{ value: 'rules', label: '规则', icon: Bell }, { value: 'notifications', label: `站内通知${unread ? ` (${unread})` : ''}`, icon: BellRing }]}
        className="glass-shell !rounded-full"
      />

      <div className="glass-card overflow-hidden">
        {loading && <div className="flex justify-center p-8 text-primary"><Dots /></div>}

        {!loading && tab === 'rules' && (rules.length === 0 ? (
          <div className="p-8 text-center text-sm text-fg-subtle">
            还没有提醒规则。到
            <button onClick={() => setCurrentPage('watchlist')} className="mx-1 text-primary-text underline-offset-4 hover:underline">自选个股</button>
            点每行的铃铛添加。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-fg-subtle">
                  <th className="p-3 text-left font-medium">股票</th>
                  <th className="p-3 text-left font-medium">规则</th>
                  <th className="p-3 text-right font-medium">最近价格</th>
                  <th className="p-3 text-left font-medium">上次触发</th>
                  <th className="p-3 text-center font-medium">推送</th>
                  <th className="p-3 text-center font-medium">启用</th>
                  <th className="p-3 text-center font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id} style={{ borderTop: '1px solid var(--g-line)' }}>
                    <td className="p-3"><p className="font-medium text-fg-title">{r.name}</p><p className="text-xs text-fg-subtle">{r.code}</p></td>
                    <td className="p-3 text-fg-muted">{r.description}{r.note ? <span className="block text-xs text-fg-subtle">{r.note}</span> : null}</td>
                    <td className="p-3 text-right tabular-nums text-fg-muted">{r.last_price > 0 ? r.last_price.toFixed(2) : '未知'}</td>
                    <td className="p-3 text-xs text-fg-muted">{fmt(r.last_hit_at)}</td>
                    <td className="p-3 text-center text-xs text-fg-muted">{r.push ? '是' : '否'}</td>
                    <td className="p-3 text-center"><Switch checked={r.enabled} onCheckedChange={() => toggle(r)} aria-label="启停" /></td>
                    <td className="p-3 text-center">
                      <button onClick={() => remove(r)} aria-label="删除" className="rounded-lg p-2 text-fg-subtle transition hover:bg-red-50 hover:text-red-500"><Trash2 size={16} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        {!loading && tab === 'notifications' && (
          <>
            <div className="flex items-center justify-between px-4 py-2 text-xs text-fg-subtle" style={{ borderBottom: '1px solid var(--g-line)' }}>
              <span>最近 100 条</span>
              <button onClick={readAll} disabled={!unread} className="flex items-center gap-1 text-primary-text disabled:opacity-40"><CheckCheck size={16} /> 全部已读</button>
            </div>
            {notes.length === 0 ? <div className="p-8 text-center text-sm text-fg-subtle">暂无提醒</div> : notes.map((n) => (
              <div key={n.id} className="space-y-1 px-4 py-3" style={{ borderTop: '1px solid var(--g-line)' }}>
                <div className="flex items-center justify-between gap-2">
                  <p className={`truncate text-sm ${n.is_read ? 'text-fg-muted' : 'font-semibold text-fg-title'}`}>{!n.is_read && <span className="mr-1 inline-block size-2 rounded-full bg-red-500" />}{n.title}</p>
                  <span className="shrink-0 text-xs tabular-nums text-fg-subtle">{fmt(n.created_at)}</span>
                </div>
                <p className="whitespace-pre-line text-xs text-fg-subtle">{n.content}</p>
                {n.push_result && n.push_result !== '未推送' && <p className="text-xs text-fg-subtle">外部推送：{n.push_result}</p>}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
