import { useEffect, useState } from 'react'
import { Bell, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import Select from './ui/select'
import { Switch, Dots } from './ui/switch'
import { listWatchAlertRules, createWatchAlertRule, updateWatchAlertRule, deleteWatchAlertRule } from '../services/api'

// v2.8 自选股盯盘提醒：单只股票的规则弹窗（自选股每行「提醒」入口）
export const WATCH_ALERT_TYPES = [
  { value: 'price_above', label: '价格上穿', unit: '元', need: true },
  { value: 'price_below', label: '价格下穿', unit: '元', need: true },
  { value: 'change_pct_above', label: '涨幅达到', unit: '%', need: true },
  { value: 'change_pct_below', label: '跌幅达到', unit: '%', need: true },
  { value: 'volume_ratio_above', label: '量比达到', unit: '倍', need: true },
  { value: 'limit_up', label: '涨停', need: false },
  { value: 'limit_down', label: '跌停', need: false },
]

const errMsg = (e, fb) => e?.response?.data?.message || fb

export default function WatchAlertRuleDialog({ stock, onClose }) {
  const [rules, setRules] = useState([])
  const [loading, setLoading] = useState(true)
  const [type, setType] = useState('price_above')
  const [threshold, setThreshold] = useState('')
  const [push, setPush] = useState(true)
  const [saving, setSaving] = useState(false)
  const meta = WATCH_ALERT_TYPES.find((t) => t.value === type)

  const load = async () => {
    setLoading(true)
    try {
      const res = await listWatchAlertRules({ code: stock.code })
      setRules(Array.isArray(res?.data) ? res.data : [])
    } catch (e) {
      toast.error(errMsg(e, '加载提醒规则失败'))
    }
    setLoading(false)
  }

  useEffect(() => {
    load()
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stock.code])

  const add = async () => {
    const body = { code: stock.code, rule_type: type, push }
    if (meta.need) {
      const v = parseFloat(threshold)
      if (!Number.isFinite(v) || v <= 0) return toast.error('请填写大于 0 的阈值')
      body.threshold = v
    }
    setSaving(true)
    try {
      await createWatchAlertRule(body)
      toast.success('提醒已添加')
      setThreshold('')
      load()
    } catch (e) {
      toast.error(errMsg(e, '添加失败'))
    }
    setSaving(false)
  }

  const toggle = async (r) => {
    try {
      await updateWatchAlertRule(r.id, { enabled: !r.enabled })
      setRules((rs) => rs.map((x) => (x.id === r.id ? { ...x, enabled: !r.enabled } : x)))
    } catch (e) {
      toast.error(errMsg(e, '操作失败'))
    }
  }

  const remove = async (r) => {
    try {
      await deleteWatchAlertRule(r.id)
      setRules((rs) => rs.filter((x) => x.id !== r.id))
    } catch (e) {
      toast.error(errMsg(e, '删除失败'))
    }
  }

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center" onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className="mask absolute inset-0" onClick={onClose} />
      <div className="relative mx-4 w-full max-w-md rounded-2xl bg-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary-text"><Bell size={16} /></span>
            <div>
              <p className="text-sm font-semibold text-fg-title">{stock.name} 盯盘提醒</p>
              <p className="text-xs text-fg-subtle">{stock.code} · 交易时段自动扫描，同一规则每天最多提醒一次</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="关闭" className="flex size-8 items-center justify-center rounded-full text-fg-subtle hover:bg-sunken"><X size={16} /></button>
        </div>

        <div className="space-y-2">
          <div className="flex gap-2">
            <Select ariaLabel="规则类型" value={type} onChange={setType} options={WATCH_ALERT_TYPES.map(({ value, label }) => ({ value, label }))} className="!w-32 shrink-0" />
            {meta.need ? (
              <div className="relative flex-1">
                <input value={threshold} onChange={(e) => setThreshold(e.target.value)} inputMode="decimal" placeholder="阈值" className="field !pr-10" onKeyDown={(e) => e.key === 'Enter' && add()} />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-fg-subtle">{meta.unit}</span>
              </div>
            ) : <div className="flex flex-1 items-center text-xs text-fg-subtle">按行情源给出的涨跌停价判断</div>}
          </div>
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-xs text-fg-muted">
              <Switch checked={push} onCheckedChange={setPush} /> 同时推送到设置页已启用的渠道
            </label>
            <button onClick={add} disabled={saving} className="btn-primary press h-8 rounded-full px-4 text-sm disabled:opacity-60">添加</button>
          </div>
          {type === 'volume_ratio_above' && <p className="text-xs text-fg-subtle">量比仅腾讯行情提供；取不到时该规则本轮跳过，不会误报。</p>}
        </div>

        <div className="mt-4 max-h-64 space-y-2 overflow-y-auto">
          {loading ? <div className="flex justify-center p-4 text-primary"><Dots /></div>
            : rules.length === 0 ? <p className="p-4 text-center text-xs text-fg-subtle">还没有提醒规则</p>
              : rules.map((r) => (
                <div key={r.id} className="flex items-center justify-between rounded-xl bg-sunken px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-fg-title">{r.description}</p>
                    <p className="text-xs text-fg-subtle">{r.last_hit_at ? `上次触发 ${new Date(r.last_hit_at).toLocaleString('zh-CN', { hour12: false })}` : '尚未触发'}{r.push ? ' · 外部推送' : ''}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Switch checked={r.enabled} onCheckedChange={() => toggle(r)} aria-label="启停" />
                    <button onClick={() => remove(r)} aria-label="删除" className="flex size-8 items-center justify-center rounded-full text-fg-subtle hover:bg-red-50 hover:text-red-500"><Trash2 size={16} /></button>
                  </div>
                </div>
              ))}
        </div>
      </div>
    </div>
  )
}
