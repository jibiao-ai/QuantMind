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
