import { useEffect, useState } from 'react'
import { Download, Smartphone, Monitor, Apple, ShieldCheck, Info, Copy } from 'lucide-react'
import toast from 'react-hot-toast'
import { isClientApp, getServerUrl } from '../services/api'

// 安装包放在服务器 ./downloads 目录，由 nginx 通过 /downloads/ 提供。
// 版本号/文件名变更时只需改这里（或在服务器上替换同名文件）。
const VERSION = '2.6.0' // Android
// Windows / macOS 安装包尚未重新构建，仍为 2.5.0（不含深色主题窗口联动）；构建 2.6.0 后改成同一个版本号
const DESKTOP_VERSION = '2.5.0'

const PACKAGES = [
  {
    key: 'android',
    title: 'Android',
    desc: '安卓手机 / 平板（Android 7.0+）',
    icon: Smartphone,
    color: 'rgb(var(--green-600))',
    bg: 'rgb(var(--green-50))',
    items: [
      { label: 'APK 安装包', file: `QuantMind-${VERSION}-android.apk`, note: '下载后允许「安装未知来源应用」即可安装' },
    ],
    tips: ['首次安装需在系统设置中允许浏览器安装应用', '应用已预置服务器地址，打开后直接登录'],
  },
  {
    key: 'windows',
    title: 'Windows',
    desc: 'Windows 10 / 11（64 位）',
    icon: Monitor,
    color: 'rgb(var(--blue-600))',
    bg: 'rgb(var(--blue-50))',
    items: [
      { label: '便携版 .exe（免安装）', file: `QuantMind-${DESKTOP_VERSION}-win-x64-portable.exe`, note: '双击即可运行，无需安装' },
    ],
    tips: ['未做代码签名，首次运行若出现 SmartScreen 提示，点「更多信息 → 仍要运行」', '应用已预置服务器地址，打开后直接登录'],
  },
  {
    key: 'macos',
    title: 'macOS',
    desc: 'macOS 11 及以上',
    icon: Apple,
    color: 'rgb(var(--primary))',
    bg: 'rgb(var(--brand-50))',
    items: [
      { label: 'Apple 芯片（M1/M2/M3/M4）', file: `QuantMind-${DESKTOP_VERSION}-mac-arm64.zip`, note: '下载后解压得到 QuantMind.app' },
      { label: 'Intel 芯片', file: `QuantMind-${DESKTOP_VERSION}-mac-x64.zip`, note: '下载后解压得到 QuantMind.app' },
    ],
    tips: ['未做代码签名：首次请「右键 → 打开」，或在 系统设置 → 隐私与安全性 中点「仍要打开」', '不确定芯片类型：左上角  → 关于本机 查看'],
  },
]

const fmtSize = (n) => {
  if (!n) return ''
  const mb = n / 1024 / 1024
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`
}

export default function ClientDownloadPage() {
  // Web 端用同源相对路径；客户端（file://）要拼上服务器地址
  const base = isClientApp() ? `${getServerUrl()}/downloads/` : '/downloads/'
  const [meta, setMeta] = useState({}) // file -> { size, ok }
  const [hashes, setHashes] = useState({}) // file -> sha256

  useEffect(() => {
    let cancelled = false
    const files = PACKAGES.flatMap((p) => p.items.map((i) => i.file))
    ;(async () => {
      const m = {}
      await Promise.all(
        files.map(async (f) => {
          try {
            const r = await fetch(base + f, { method: 'HEAD' })
            m[f] = { ok: r.ok, size: Number(r.headers.get('content-length')) || 0 }
          } catch {
            m[f] = { ok: false, size: 0 }
          }
        })
      )
      if (!cancelled) setMeta(m)
      try {
        const txt = await (await fetch(base + 'SHA256SUMS.txt')).text()
        const h = {}
        txt.split('\n').forEach((line) => {
          const mt = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i)
          if (mt) h[mt[2]] = mt[1]
        })
        if (!cancelled) setHashes(h)
      } catch { /* 没有校验文件就不展示 */ }
    })()
    return () => { cancelled = true }
  }, [base])

  const copy = (text) => {
    navigator.clipboard?.writeText(text).then(() => toast.success('已复制'), () => toast.error('复制失败'))
  }

  return (
    <div id="client-download-page" className="p-4 md:p-6 max-w-5xl mx-auto">
      <header className="mb-6">
        <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
          <Download size={24} style={{ color: 'rgb(var(--primary))' }} /> 客户端下载
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          QuantMind 安卓 {VERSION} · Windows / macOS {DESKTOP_VERSION} 客户端，安装后用与网页端相同的账号登录。
        </p>
      </header>

      <section id="download-cards" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PACKAGES.map((p) => {
          const Icon = p.icon
          return (
            <article key={p.key} id={`download-${p.key}`} className="bg-card rounded-2xl border border-gray-100 p-5 flex flex-col">
              <div className="flex items-center gap-3 mb-4">
                <div className="size-10 rounded-xl flex items-center justify-center" style={{ background: p.bg }}>
                  <Icon size={24} style={{ color: p.color }} />
                </div>
                <div>
                  <h3 className="font-semibold text-gray-900">{p.title}</h3>
                  <p className="text-xs text-gray-400">{p.desc}</p>
                </div>
              </div>

              <div className="space-y-3 flex-1">
                {p.items.map((it) => {
                  const m = meta[it.file]
                  const missing = m && !m.ok
                  return (
                    <div key={it.file}>
                      <a
                        href={missing ? undefined : base + it.file}
                        download
                        aria-disabled={missing}
                        className={`w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-medium transition ${
                          missing ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : 'text-on-color hover:opacity-90'
                        }`}
                        style={missing ? {} : { background: p.color }}
                        onClick={(e) => { if (missing) e.preventDefault() }}
                      >
                        <Download size={16} />
                        {it.label}
                        {m?.ok && m.size > 0 && <span className="text-xs opacity-80">· {fmtSize(m.size)}</span>}
                      </a>
                      <p className="text-xs text-gray-400 mt-2 px-1">{missing ? '安装包暂未上线' : it.note}</p>
                      {hashes[it.file] && (
                        <button
                          type="button"
                          onClick={() => copy(hashes[it.file])}
                          className="mt-1 px-1 flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600 font-mono break-all text-left"
                          title="点击复制 SHA-256"
                        >
                          <Copy size={16} className="flex-shrink-0" /> SHA-256 {hashes[it.file].slice(0, 16)}…
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>

              <ul className="mt-4 pt-3 border-t border-gray-50 space-y-2">
                {p.tips.map((t) => (
                  <li key={t} className="text-xs text-gray-500 flex gap-2"><Info size={16} className="mt-1 flex-shrink-0 text-gray-300 dark:text-gray-500" />{t}</li>
                ))}
              </ul>
            </article>
          )
        })}
      </section>

      <section id="download-notes" className="mt-6 bg-card rounded-2xl border border-gray-100 p-5">
        <h3 className="text-sm font-semibold text-gray-800 flex items-center gap-2 mb-2">
          <ShieldCheck size={16} style={{ color: 'rgb(var(--primary))' }} /> 使用说明
        </h3>
        <ul className="text-xs text-gray-500 space-y-2 list-disc pl-5">
          <li>客户端只是「外壳」，数据和账号都在服务器上；登录页的「服务器地址」默认已填好，一般无需修改。</li>
          <li>安装包暂未做官方代码签名，系统首次运行会有安全提示，属正常现象；可用上面的 SHA-256 校验文件是否完整。</li>
          <li>下载异常或系统不支持时，请联系管理员。</li>
        </ul>
      </section>
    </div>
  )
}
