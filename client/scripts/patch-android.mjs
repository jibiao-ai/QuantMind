// cap add/sync 生成的 AndroidManifest 默认不允许明文 HTTP；自建服务常用 http://IP，
// 这里确保 usesCleartextTraffic=true，并补上网络权限。幂等，可重复执行。
import { readFileSync, writeFileSync, existsSync, cpSync, readdirSync, copyFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = resolve(root, 'android/app/src/main/AndroidManifest.xml')
if (!existsSync(manifest)) { console.error('未找到 AndroidManifest.xml，请先执行 npm run android:init'); process.exit(1) }

let xml = readFileSync(manifest, 'utf8')
if (!xml.includes('usesCleartextTraffic')) {
  xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"')
}
for (const perm of ['android.permission.INTERNET', 'android.permission.ACCESS_NETWORK_STATE']) {
  if (!xml.includes(perm)) xml = xml.replace('</manifest>', `    <uses-permission android:name="${perm}" />\n</manifest>`)
}
writeFileSync(manifest, xml)
console.log('[patch-android] AndroidManifest 已更新')

// 同步版本号：versionName = package.json.version；versionCode = major*10000 + minor*100 + patch
// （Android 要求 versionCode 递增才能覆盖安装旧版；android/ 目录不入库，所以每次 sync 后在这里写入）
const gradle = resolve(root, 'android/app/build.gradle')
if (existsSync(gradle)) {
  const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  const [maj, min, pat] = version.split('.').map((n) => parseInt(n, 10) || 0)
  const code = maj * 10000 + min * 100 + pat
  let g = readFileSync(gradle, 'utf8')
  g = g.replace(/versionCode\s+\d+/, `versionCode ${code}`).replace(/versionName\s+"[^"]*"/, `versionName "${version}"`)
  writeFileSync(gradle, g)
  console.log(`[patch-android] versionName=${version} versionCode=${code}`)
}

// 应用图标 / 启动图：使用网站 logo（resources/android 由 logo.svg 生成并入库；android/ 目录不入库，
// 所以每次 sync 后在这里覆盖 Capacitor 默认的占位图标）
const res = resolve(root, 'android/app/src/main/res')
const mine = resolve(root, 'resources/android')
if (existsSync(res) && existsSync(mine)) {
  for (const d of readdirSync(mine)) {
    if (d.startsWith('mipmap-')) cpSync(resolve(mine, d), resolve(res, d), { recursive: true })
  }
  // 自适应图标背景色 = logo 底色 #513CC8（前景是白色 Q+闪电）
  const bg = resolve(res, 'values/ic_launcher_background.xml')
  writeFileSync(bg, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#513CC8</color>\n</resources>\n')
  // 启动图
  for (const d of readdirSync(res)) {
    if (/^drawable(-port|-land)?(-[a-z]*dpi)?$/.test(d) && existsSync(resolve(res, d, 'splash.png'))) {
      const src = resolve(mine, d.includes('land') ? 'splash-land.png' : 'splash-port.png')
      if (existsSync(src)) copyFileSync(src, resolve(res, d, 'splash.png'))
    }
  }
  console.log('[patch-android] 应用图标/启动图已替换为 QuantMind logo')
}
