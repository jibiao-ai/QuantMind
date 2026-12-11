import { useState, useEffect, useCallback } from 'react'
import toast from 'react-hot-toast'
import {
  Plug, RefreshCw, Plus, Trash2, Play, CheckCircle2, XCircle, HelpCircle,
  ExternalLink, Wrench, Terminal, Power, Pencil, X, ShieldAlert
} from 'lucide-react'
import {
  listMCPServers, createMCPServer, updateMCPServer, deleteMCPServer,
  testMCPServer, callMCPTool
} from '../services/api'
import useStore from '../store/useStore'

const CATEGORY = { market: '行情', fundamental: '基本面', trade: '交易' }
const errMsg = (e, d) => e?.response?.data?.message || e?.message || d

function StatusBadge({ status }) {
  if (status === 'online')
    return <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-sm bg-green-50 text-green-600"><CheckCircle2 size={16} />在线</span>
  if (status === 'offline')
    return <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-sm bg-red-50 text-red-500"><XCircle size={16} />离线</span>
  return <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-sm bg-gray-100 text-gray-500"><HelpCircle size={16} />未检测</span>
}

// 根据 JSON Schema 生成默认参数，便于调试台一键试跑
function sampleArgs(schema) {
  const out = {}
  const props = schema?.properties || {}
  const req = new Set(schema?.required || [])
  Object.entries(props).forEach(([k, v]) => {
    // symbol 即使是可选项也默认填上：否则 get_realtime_data 会拉取全市场行情，又慢又大
    if (!req.has(k) && k !== 'symbol') return
    // symbol 的 schema 常是 anyOf[string,null]（无 type 字段），统一给示例代码
    if (k === 'symbol') out[k] = '600519'
    else if (v.default !== undefined) out[k] = v.default
    else if (v.type === 'string') out[k] = ''
    else if (v.type === 'integer' || v.type === 'number') out[k] = 10
    else if (v.type === 'boolean') out[k] = true
    else if (v.type === 'array') out[k] = []
    else out[k] = null
  })
  return out
}

function ServerForm({ initial, onClose, onSaved }) {
  const editing = !!initial?.id
  const [form, setForm] = useState({
    name: initial?.name || '',
    url: initial?.url || '',
    category: initial?.category || 'market',
    description: initial?.description || '',
    homepage: initial?.homepage || '',
    headerText: '',
  })
  const [saving, setSaving] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  const submit = async (e) => {
    e.preventDefault()
    let headers
    if (form.headerText.trim()) {
      headers = {}
      for (const line of form.headerText.split('\n')) {
        const i = line.indexOf(':')
        if (i < 1) { toast.error(`请求头格式错误: ${line}（应为 Key: Value）`); return }
        headers[line.slice(0, i).trim()] = line.slice(i + 1).trim()
      }
    }
    setSaving(true)
    try {
      const payload = { ...form }
      delete payload.headerText
      if (headers) payload.headers = headers
      const res = editing ? await updateMCPServer(initial.id, payload) : await createMCPServer(payload)
      if (res.code === 0) { toast.success(editing ? '已保存' : '已添加，正在检测连通性'); onSaved() }
      else toast.error(res.message || '保存失败')
    } catch (err) { toast.error(errMsg(err, '保存失败')) }
    setSaving(false)
  }

  const input = 'w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-primary focus:outline-none'
  return (
    <div className="fixed inset-0 z-50 bg-black/40 dark:bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()}
        className="bg-card rounded-2xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold text-gray-900">{editing ? '编辑 MCP 服务' : '添加 MCP 服务'}</h3>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700"><X size={16} /></button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-gray-500">名称</label>
            <input className={input} value={form.name} onChange={set('name')} disabled={initial?.builtin} placeholder="如 china-stock-mcp" required />
          </div>
          <div>
            <label className="text-xs text-gray-500">Streamable HTTP 地址</label>
            <input className={input} value={form.url} onChange={set('url')} placeholder="http://host:8081/mcp" required />
          </div>
          <div>
            <label className="text-xs text-gray-500">类别</label>
            <select className={input} value={form.category} onChange={set('category')}>
              <option value="market">行情（会被行情接口使用）</option>
              <option value="fundamental">基本面</option>
              <option value="trade">交易（仅调试台可调用）</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-gray-500">说明</label>
            <input className={input} value={form.description} onChange={set('description')} />
          </div>
          <div>
            <label className="text-xs text-gray-500">
              请求头（每行一个，如 Authorization: Bearer xxx）
              {editing && initial.header_keys?.length > 0 && <span className="text-amber-600">　已配置：{initial.header_keys.join(', ')}（留空则保持不变）</span>}
            </label>
            <textarea className={input + ' font-mono'} rows={3} value={form.headerText} onChange={set('headerText')} placeholder="Authorization: Bearer ..." />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg bg-gray-100 text-gray-600">取消</button>
          <button type="submit" disabled={saving} className="px-4 py-2 text-sm rounded-lg text-on-color disabled:opacity-50" style={{ background: 'rgb(var(--primary))' }}>
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
      </form>
    </div>
  )
}

function Console({ server, tools }) {
  const [tool, setTool] = useState(tools[0]?.name || '')
  const [argText, setArgText] = useState('{}')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState(null)
  const current = tools.find(t => t.name === tool)

  useEffect(() => {
    if (current) setArgText(JSON.stringify(sampleArgs(current.inputSchema), null, 2))
  }, [tool]) // eslint-disable-line

  const run = async () => {
    let args
    try { args = JSON.parse(argText || '{}') } catch { toast.error('参数不是合法 JSON'); return }
    setRunning(true); setResult(null)
    try {
      const res = await callMCPTool(server.id, { tool, arguments: args })
      if (res.code === 0) setResult({ ok: !res.data.result.is_error, ms: res.data.elapsed_ms, body: res.data.result.data ?? res.data.result.text })
      else setResult({ ok: false, body: res.message })
    } catch (e) { setResult({ ok: false, body: errMsg(e, '调用失败') }) }
    setRunning(false)
  }

  const isTrade = server.category === 'trade'
  return (
    <div className="mt-3 border border-gray-200 rounded-xl p-4 bg-gray-50/50">
      <div className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-3"><Terminal size={16} />调试台</div>
      {isTrade && (
        <div className="flex items-start gap-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-3">
          <ShieldAlert size={16} className="mt-1 flex-shrink-0" />
          交易类服务：下单类工具会产生真实委托。请确认当前为模拟盘环境，并核对参数后再执行。
        </div>
      )}
      <select value={tool} onChange={e => setTool(e.target.value)}
        className="w-full px-3 py-2 bg-card border border-gray-200 rounded-lg text-sm mb-2">
        {tools.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
      </select>
      {current?.description && <p className="text-xs text-gray-500 mb-2 line-clamp-3">{current.description}</p>}
      <textarea value={argText} onChange={e => setArgText(e.target.value)} rows={6}
        className="w-full px-3 py-2 bg-card border border-gray-200 rounded-lg text-xs font-mono focus:border-primary focus:outline-none" />
      <button onClick={run} disabled={running || !tool}
        className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-sm rounded-lg text-on-color disabled:opacity-50" style={{ background: 'rgb(var(--primary))' }}>
        <Play size={16} />{running ? '调用中...' : '执行'}
      </button>
      {result && (
        <div className="mt-3">
          <div className={`text-xs mb-1 ${result.ok ? 'text-green-600' : 'text-red-500'}`}>
            {result.ok ? '成功' : '失败'}{result.ms != null && ` · ${result.ms} ms`}
          </div>
          <pre className="bg-card border border-gray-200 rounded-lg p-3 text-xs overflow-auto max-h-80 whitespace-pre-wrap break-all">
            {typeof result.body === 'string' ? result.body : JSON.stringify(result.body, null, 2)}
          </pre>
        </div>
      )}
    </div>
  )
}

export default function MCPServersPage() {
  const { user } = useStore()
  const isAdmin = user?.role === 'admin'
  const [servers, setServers] = useState([])
  const [catalog, setCatalog] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(null)
  const [testing, setTesting] = useState(null)
  const [toolsMap, setToolsMap] = useState({})
  const [openId, setOpenId] = useState(null)
  const [tab, setTab] = useState('tools')

  const load = useCallback(async () => {
    try {
      const res = await listMCPServers()
      if (res.code === 0) { setServers(res.data.servers || []); setCatalog(res.data.catalog || []) }
    } catch (e) { toast.error(errMsg(e, '加载失败')) }
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const test = async (s) => {
    setTesting(s.id)
    try {
      const res = await testMCPServer(s.id)
      if (res.code === 0) {
        if (res.data.ok) { toast.success(`${s.name} 在线，${res.data.tools.length} 个工具`); setToolsMap(m => ({ ...m, [s.id]: res.data.tools })) }
        else toast.error(`连接失败：${res.data.error}`, { duration: 6000 })
      }
    } catch (e) { toast.error(errMsg(e, '检测失败')) }
    setTesting(null); load()
  }

  const toggle = async (s) => {
    const res = await updateMCPServer(s.id, { enabled: !s.enabled })
    if (res.code === 0) { toast.success(s.enabled ? '已停用' : '已启用'); load() }
  }
  const remove = async (s) => {
    if (!window.confirm(`确定删除 MCP 服务「${s.name}」？`)) return
    try { const res = await deleteMCPServer(s.id); if (res.code === 0) { toast.success('已删除'); load() } else toast.error(res.message) }
    catch (e) { toast.error(errMsg(e, '删除失败')) }
  }
  const open = async (s, which) => {
    if (openId === s.id && tab === which) { setOpenId(null); return }
    setOpenId(s.id); setTab(which)
    if (!toolsMap[s.id]) {
      try { const res = await testMCPServer(s.id); if (res.code === 0 && res.data.ok) setToolsMap(m => ({ ...m, [s.id]: res.data.tools })); else toast.error(res.data?.error || '获取工具失败'); load() }
      catch (e) { toast.error(errMsg(e, '获取工具失败')) }
    }
  }

  const existing = new Set(servers.map(s => s.name))
  const addable = catalog.filter(c => !existing.has(c.name))

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2"><Plug size={24} style={{ color: 'rgb(var(--primary))' }} />MCP 数据源</h2>
          <p className="text-xs text-gray-400 mt-1">接入开源社区 MCP 服务（Streamable HTTP）。行情类服务会被后端 /api/mcp/market/* 统一使用。</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button onClick={() => { setLoading(true); load() }} className="p-2 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200"><RefreshCw size={16} /></button>
          {isAdmin && (
            <button onClick={() => setForm({})} className="inline-flex items-center gap-1 whitespace-nowrap px-3 py-2 text-sm rounded-lg text-on-color" style={{ background: 'rgb(var(--primary))' }}>
              <Plus size={16} />添加
            </button>
          )}
        </div>
      </div>

      {loading ? <div className="text-center text-gray-400 py-16">加载中...</div> : (
        <div className="space-y-3">
          {servers.map(s => (
            <div key={s.id} className="bg-card border border-gray-200 rounded-xl p-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0 flex-1 w-full">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-gray-900">{s.name}</span>
                    <StatusBadge status={s.status} />
                    <span className="text-xs px-2 py-1 rounded bg-accent text-primary">{CATEGORY[s.category] || s.category}</span>
                    {s.builtin && <span className="text-xs px-2 py-1 rounded bg-blue-50 text-blue-600">内置</span>}
                    {!s.enabled && <span className="text-xs px-2 py-1 rounded bg-gray-100 text-gray-500">已停用</span>}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">{s.description}</p>
                  <p className="text-xs text-gray-400 mt-1 font-mono break-all">{s.url}</p>
                  {s.status === 'online' && <p className="text-xs text-gray-400 mt-1">{s.server_info} · {s.tool_count} 个工具</p>}
                  {s.status === 'offline' && s.last_error && (() => {
                    // 需要 OAuth 授权的服务（如富途官方托管 MCP）：给出可操作的提示，而不是一串 401 JSON
                    const m = s.last_error.match(/"authorization_url":"([^"]+)"/)
                    if (/HTTP 401/.test(s.last_error) && m) {
                      return (
                        <div className="text-xs mt-1 p-2 rounded-lg bg-amber-50 text-amber-700 leading-relaxed">
                          该服务需要你自己的授权令牌（OAuth）。请先在
                          <a href={m[1]} target="_blank" rel="noreferrer" className="underline mx-1">富途授权页</a>
                          完成授权，拿到 Bearer Token 后，点右侧「编辑」，在请求头里填
                          <code className="mx-1 px-1 bg-amber-100 rounded">Authorization: Bearer 你的令牌</code>
                          再点「检测」。未授权前保持离线属正常现象。
                        </div>
                      )
                    }
                    return <p className="text-xs text-red-500 mt-1 break-all">{s.last_error}</p>
                  })()}
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button onClick={() => test(s)} disabled={testing === s.id} className="inline-flex items-center gap-1 px-3 py-2 text-xs rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200 disabled:opacity-50">
                    <RefreshCw size={16} className={testing === s.id ? 'animate-spin' : ''} />检测
                  </button>
                  <button onClick={() => open(s, 'tools')} className="inline-flex items-center gap-1 px-3 py-2 text-xs rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200"><Wrench size={16} />工具</button>
                  {isAdmin && <>
                    <button onClick={() => open(s, 'console')} className="inline-flex items-center gap-1 px-3 py-2 text-xs rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200"><Terminal size={16} />调试</button>
                    <button onClick={() => toggle(s)} className="p-2 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200" title={s.enabled ? '停用' : '启用'}><Power size={16} /></button>
                    <button onClick={() => setForm(s)} className="p-2 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200" title="编辑"><Pencil size={16} /></button>
                    {!s.builtin && <button onClick={() => remove(s)} className="p-2 rounded-lg bg-red-50 text-red-500 hover:bg-red-100" title="删除"><Trash2 size={16} /></button>}
                  </>}
                  {s.homepage && <a href={s.homepage} target="_blank" rel="noreferrer" className="p-2 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200"><ExternalLink size={16} /></a>}
                </div>
              </div>

              {openId === s.id && (toolsMap[s.id]
                ? (tab === 'tools'
                  ? <div className="mt-3 grid gap-2 md:grid-cols-2">
                      {toolsMap[s.id].map(t => (
                        <div key={t.name} className="border border-gray-100 rounded-lg p-3 bg-gray-50/60">
                          <div className="text-xs font-mono font-semibold text-primary">{t.name}</div>
                          <div className="text-xs text-gray-500 mt-1 line-clamp-3">{t.description}</div>
                          <div className="text-xs text-gray-400 mt-1 font-mono">{Object.keys(t.inputSchema?.properties || {}).join(', ')}</div>
                        </div>
                      ))}
                    </div>
                  : <Console server={s} tools={toolsMap[s.id]} />)
                : <div className="mt-3 text-xs text-gray-400">加载工具中...</div>)}
            </div>
          ))}
        </div>
      )}

      {isAdmin && addable.length > 0 && (
        <div className="mt-8">
          <h3 className="text-sm font-semibold text-gray-700 mb-2">社区 MCP 目录</h3>
          <div className="grid gap-3 md:grid-cols-2">
            {addable.map(c => (
              <div key={c.name} className="border border-dashed border-gray-300 rounded-xl p-4 bg-card">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-gray-900 text-sm">{c.name}</span>
                  <span className="text-xs px-2 py-1 rounded bg-accent text-primary">{CATEGORY[c.category]}</span>
                  {c.needs_auth && <span className="text-xs px-2 py-1 rounded bg-amber-50 text-amber-600">需授权</span>}
                </div>
                <p className="text-xs text-gray-500 mt-1">{c.description}</p>
                {c.note && <p className="text-xs text-gray-400 mt-1">{c.note}</p>}
                <button onClick={() => setForm({ name: c.name, url: c.url, category: c.category, description: c.description, homepage: c.homepage })}
                  className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline"><Plus size={16} />添加</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {form && <ServerForm initial={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); load() }} />}
    </div>
  )
}
