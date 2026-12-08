// 以「客户端模式」构建前端(相对路径 base)，并把产物复制到 client/web，供 Electron / Capacitor 共用。
import { execSync } from 'node:child_process'
import { existsSync, rmSync, cpSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const frontend = resolve(root, '..', 'frontend')
const out = resolve(root, 'web')

const run = (cmd) => execSync(cmd, { cwd: frontend, stdio: 'inherit', env: { ...process.env, CLIENT_BUILD: '1' } })

if (!existsSync(resolve(frontend, 'node_modules'))) run('npm ci --no-audit --no-fund')
run('npm run build')

rmSync(out, { recursive: true, force: true })
cpSync(resolve(frontend, 'dist'), out, { recursive: true })
console.log('[build-web] 已输出到', out)
