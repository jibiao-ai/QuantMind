// cap add/sync 生成的 AndroidManifest 默认不允许明文 HTTP；自建服务常用 http://IP，
// 这里确保 usesCleartextTraffic=true，并补上网络权限。幂等，可重复执行。
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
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
