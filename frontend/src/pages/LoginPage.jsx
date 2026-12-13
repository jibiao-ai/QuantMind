import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { login, isClientApp, getServerUrl, setServerUrl, checkServer } from '../services/api'
import useStore from '../store/useStore'
import toast from 'react-hot-toast'
import { Lock, User, Eye, EyeOff, Server, CheckCircle2, Loader2 } from 'lucide-react'
import Logo from '../components/Logo'
import ThemeToggle from '../components/ThemeToggle'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'

// 注意：Field 必须定义在组件外部。定义在 LoginPage 内部时每次输入都会生成新的组件类型，
// React 会卸载并重建输入框，导致焦点丢失、每次只能输入一个字符。
// 字段：标签与输入间距 8；图标 16 放在 40 高输入框内垂直居中，距左 12，输入文字左内边距 40 → 所有字段文字共用一条左对齐线
const Field = ({ label, icon: Icon, right, children }) => (
  <div className="space-y-2">
    <label className="block px-1 text-xs font-medium text-fg-muted">{label}</label>
    <div className="relative">
      <Icon size={16} className="pointer-events-none absolute left-4 top-1/2 z-[1] -translate-y-1/2 text-fg-subtle" />
      {children}
      {right}
    </div>
  </div>
)

export default function LoginPage() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [showPwd, setShowPwd] = useState(false)
  const { setAuth } = useStore()
  const navigate = useNavigate()
  const client = isClientApp()
  const [serverUrl, setServerInput] = useState(getServerUrl())
  const [serverOk, setServerOk] = useState(false)
  const [checking, setChecking] = useState(false)

  const verifyServer = async () => {
    setChecking(true)
    try {
      const base = await checkServer(serverUrl)
      setServerUrl(base); setServerInput(base); setServerOk(true)
      toast.success('服务器连接正常')
      return true
    } catch (err) {
      setServerOk(false)
      toast.error(err.message === '请输入服务器地址' || err.message?.startsWith('该地址')
        ? err.message : '无法连接服务器，请检查地址、网络与端口')
      return false
    } finally { setChecking(false) }
  }

  const handleLogin = async (e) => {
    e.preventDefault()
    if (client && !serverOk && !(await verifyServer())) return
    if (!username || !password) { toast.error('请输入用户名和密码'); return }
    setLoading(true)
    try {
      const res = await login(username, password)
      if (res.code === 0) {
        setAuth(res.data.token, res.data.user)
        toast.success('登录成功')
        navigate('/')
      } else {
        toast.error(res.message || '登录失败')
      }
    } catch (err) {
      toast.error(err.response?.data?.message || '登录失败，请检查用户名和密码')
    }
    setLoading(false)
  }

  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-y-auto overflow-x-hidden px-4"
      style={{ paddingTop: 'max(16px, var(--safe-top))', paddingBottom: 'max(16px, var(--safe-bottom))' }}
    >
      <div className="absolute right-4 top-4 w-32" style={{ top: 'max(16px, var(--safe-top))' }}>
        <ThemeToggle className="glass-shell !rounded-full" />
      </div>
      <div className="rise-stagger w-full max-w-sm py-6">
        {/* Logo：64 展示尺寸，其余元素与其居中对齐 */}
        <div className="mb-6 text-center">
          <Logo size={64} className="mx-auto mb-4" />
          <h1 className="text-2xl font-semibold">QuantMind</h1>
          <p className="mt-1 text-sm text-gray-500">A股 AI 量化炒股平台</p>
        </div>

        {/* 登录卡片：圆角 16 / 内边距 24 → 内部控件圆角 8（≤ 16-24 的同心下限，使用控件档位 8） */}
        <div className="glass-card p-6">
          <h2 className="mb-4 text-center text-base font-semibold">登录系统</h2>
          <form onSubmit={handleLogin} className="space-y-4">
            {client && (
              <Field label="服务器地址" icon={Server}>
                <div className="flex gap-2">
                  <Input
                    type="text" value={serverUrl} inputMode="url" autoCapitalize="off" autoCorrect="off"
                    onChange={(e) => { setServerInput(e.target.value); setServerOk(false) }}
                    placeholder="http://192.168.1.10 或 https://…"
                    className="!pl-10"
                  />
                  <Button type="button" variant="outline" size="lg" onClick={verifyServer} disabled={checking} className="shrink-0 px-4">
                    {serverOk ? <CheckCircle2 size={16} className="text-green-500" /> : checking ? <Loader2 size={16} className="animate-spin" /> : '测试'}
                  </Button>
                </div>
              </Field>
            )}
            <Field label="用户名" icon={User}>
              <Input
                type="text" value={username} onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入用户名" autoComplete="username" autoCapitalize="off"
                className="!pl-10"
              />
            </Field>
            <Field
              label="密码" icon={Lock}
              right={
                <button type="button" onClick={() => setShowPwd(!showPwd)} aria-label={showPwd ? '隐藏密码' : '显示密码'}
                  className="absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-fg-subtle transition-colors hover:bg-sunken hover:text-foreground">
                  {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              }
            >
              <Input
                type={showPwd ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码" autoComplete="current-password"
                className="!pl-10 !pr-10"
              />
            </Field>
            <Button type="submit" size="lg" disabled={loading} className="w-full">
              {loading ? <><Loader2 size={16} className="animate-spin" /> 登录中…</> : '登 录'}
            </Button>
          </form>
          <p className="mt-4 text-center text-xs text-gray-500">智能量化 · 数据驱动 · AI 赋能投资决策</p>
        </div>

        <p className="mt-6 text-center text-xs text-gray-500">
          Powered by Hermes Agent · DeepSeek · Baostock · 东方财富
          <br />QuantMind v2.8.1 &copy; 2026
        </p>
      </div>
    </div>
  )
}
