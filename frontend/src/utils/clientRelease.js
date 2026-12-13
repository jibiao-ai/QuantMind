// 客户端安装包的版本解析：页面不再硬编码版本号。
//
// 版本来源（按优先级）：
//   1) 服务器 /downloads/versions.json（发版时由 CI 生成，随安装包一起放进 downloads 目录）
//   2) 文件缺失或格式不对时：读取 /downloads/ 目录列表（nginx autoindex），按命名规则为每个平台挑出最高版本
//   3) 都拿不到时：用构建时注入的 client/package.json 版本（__CLIENT_VERSION__）
//
// 安装包命名规则（与 client/package.json 的 build 配置、client/ci/client-release.yml 保持一致）：
//   Android  QuantMind-<ver>-android.apk
//   Windows  QuantMind-<ver>-win-x64-portable.exe
//   macOS    QuantMind-<ver>-mac-arm64.zip / QuantMind-<ver>-mac-x64.zip
//
// versions.json 格式：
//   { "version": "2.8.0", "platforms": { "android": "2.8.0", "windows": "2.8.0", "macos": "2.8.0" } }
//   platforms 可省略（三端都用 version）；单个平台也可写成 { "version": "2.8.0" }。

export const PLATFORMS = ['android', 'windows', 'macos']

export const fileNames = {
  android: (v) => [`QuantMind-${v}-android.apk`],
  windows: (v) => [`QuantMind-${v}-win-x64-portable.exe`],
  macos: (v) => [`QuantMind-${v}-mac-arm64.zip`, `QuantMind-${v}-mac-x64.zip`],
}

const PATTERNS = {
  android: /^QuantMind-(\d+\.\d+\.\d+)-android\.apk$/,
  windows: /^QuantMind-(\d+\.\d+\.\d+)-win-x64-portable\.exe$/,
  macos: /^QuantMind-(\d+\.\d+\.\d+)-mac-(?:arm64|x64)\.zip$/,
}

const SEMVER = /^\d+\.\d+\.\d+$/

export const cmpVersion = (a, b) => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
  return 0
}

// versions.json -> { android, windows, macos }；不合法返回 null
export function parseVersionsJson(data) {
  if (!data || typeof data !== 'object') return null
  const fallback = SEMVER.test(data.version || '') ? data.version : null
  const out = {}
  for (const p of PLATFORMS) {
    const raw = data.platforms?.[p]
    const v = typeof raw === 'string' ? raw : raw?.version
    out[p] = SEMVER.test(v || '') ? v : fallback
  }
  return PLATFORMS.every((p) => out[p]) ? out : null
}

// 目录列表 HTML（或任意含文件名的文本）-> 每个平台的最高版本；一个都找不到返回 null
export function detectFromListing(text) {
  const names = new Set()
  for (const m of String(text || '').matchAll(/QuantMind-[\w.-]+?\.(?:apk|exe|zip)/g)) names.add(m[0])
  const out = {}
  for (const p of PLATFORMS) {
    for (const n of names) {
      const m = n.match(PATTERNS[p])
      if (m && (!out[p] || cmpVersion(m[1], out[p]) > 0)) out[p] = m[1]
    }
  }
  return Object.keys(out).length ? out : null
}

// 构建时注入的客户端版本（vite define）；非 Vite 环境下为 null
// eslint-disable-next-line no-undef
export const BUILD_VERSION = typeof __CLIENT_VERSION__ !== 'undefined' ? __CLIENT_VERSION__ : null

// 解析三端版本。返回 { versions: {android, windows, macos}, source: 'versions.json' | 'listing' | 'build' }
export async function resolveClientVersions(base, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(base + 'versions.json', { cache: 'no-store' })
    if (r.ok) {
      const v = parseVersionsJson(await r.json())
      if (v) return { versions: v, source: 'versions.json' }
    }
  } catch { /* 走降级 */ }

  try {
    const r = await fetchImpl(base, { cache: 'no-store' })
    if (r.ok) {
      const v = detectFromListing(await r.text())
      if (v) {
        const versions = {}
        for (const p of PLATFORMS) versions[p] = v[p] || BUILD_VERSION
        return { versions, source: 'listing' }
      }
    }
  } catch { /* 走降级 */ }

  const versions = {}
  for (const p of PLATFORMS) versions[p] = BUILD_VERSION
  return { versions, source: 'build' }
}
