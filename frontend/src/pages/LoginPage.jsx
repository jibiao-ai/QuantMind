import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { login, isClientApp, getServerUrl, setServerUrl, checkServer } from '../services/api'
import useStore from '../store/useStore'
import toast from 'react-hot-toast'
import { Lock, User, Eye, EyeOff, Server, CheckCircle2, Loader2 } from 'lucide-react'
import Logo from '../components/Logo'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'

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

  const Field = ({ label, icon: Icon, right, children }) => (
    <div className="space-y-1.5">
      <label className="text-xs font-medium text-gray-600">{label}</label>
      <div className="relative">
        <Icon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        {children}
        {right}
      </div>
    </div>
  )

  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-y-auto overflow-x-hidden px-4"
      style={{
        background:
          'radial-gradient(900px 500px at 15% 10%, hsl(254 80% 94% / .9), transparent 60%), radial-gradient(800px 500px at 90% 95%, hsl(249 70% 92% / .8), transparent 55%), hsl(var(--background))',
        paddingTop: 'max(1rem, var(--safe-top))',
        paddingBottom: 'max(1rem, var(--safe-bottom))',
      }}
    >
      <div className="w-full max-w-[22rem] py-6 page-in">
        {/* Logo */}
        <div className="mb-6 text-center">
          <Logo size={64} className="mx-auto mb-3 drop-shadow-[0_8px_20px_rgba(81,60,200,0.35)]" />
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">QuantMind</h1>
          <p className="mt-1 text-[13px] text-gray-500">A股 AI 量化炒股平台</p>
        </div>

        {/* 登录卡片 */}
        <div className="rounded-2xl border border-border/80 bg-card/90 p-5 shadow-pop backdrop-blur sm:p-6">
          <h2 className="mb-4 text-center text-base font-semibold text-gray-900">登录系统</h2>
          <form onSubmit={handleLogin} className="space-y-3.5">
            {client && (
              <Field label="服务器地址" icon={Server}>
                <div className="flex gap-2">
                  <Input
                    type="text" value={serverUrl} inputMode="url" autoCapitalize="off" autoCorrect="off"
                    onChange={(e) => { setServerInput(e.target.value); setServerOk(false) }}
                    placeholder="http://192.168.1.10 或 https://…"
                    className="h-10 pl-9 text-[13px]"
                  />
                  <Button type="button" variant="outline" onClick={verifyServer} disabled={checking} className="h-10 shrink-0 px-3 text-[13px]">
                    {serverOk ? <CheckCircle2 size={16} className="text-green-500" /> : checking ? <Loader2 size={14} className="animate-spin" /> : '测试'}
                  </Button>
                </div>
              </Field>
            )}
            <Field label="用户名" icon={User}>
              <Input
                type="text" value={username} onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入用户名" autoComplete="username" autoCapitalize="off"
                className="h-10 pl-9"
              />
            </Field>
            <Field
              label="密码" icon={Lock}
              right={
                <button type="button" onClick={() => setShowPwd(!showPwd)} aria-label={showPwd ? '隐藏密码' : '显示密码'}
                  className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-600">
                  {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              }
            >
              <Input
                type={showPwd ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码" autoComplete="current-password"
                className="h-10 pl-9 pr-10"
              />
            </Field>
            <Button type="submit" disabled={loading} className="mt-1 h-10 w-full text-sm shadow-[0_4px_14px_rgba(81,60,200,0.30)]">
              {loading ? <><Loader2 size={15} className="animate-spin" /> 登录中…</> : '登 录'}
            </Button>
          </form>
          <p className="mt-4 text-center text-[11px] text-gray-400">智能量化 · 数据驱动 · AI 赋能投资决策</p>
        </div>

        <p className="mt-5 text-center text-[11px] leading-relaxed text-gray-400">
          Powered by Hermes Agent · DeepSeek · Baostock · 东方财富
          <br />QuantMind v2.5 &copy; 2026
        </p>
      </div>
    </div>
  )
}
