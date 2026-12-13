import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// 客户端版本号：优先 client/package.json（与安装包同源）；Docker 构建上下文只有 frontend/，此时退回 frontend/package.json
const readVersion = (rel) => {
  const f = fileURLToPath(new URL(rel, import.meta.url))
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).version : null
}
const clientVersion = readVersion('../client/package.json') || readVersion('./package.json')

// CLIENT_BUILD=1：给 Electron(file://) / Capacitor 打包，资源必须用相对路径
const isClient = process.env.CLIENT_BUILD === '1'

export default defineConfig({
  base: isClient ? './' : '/',
  plugins: [react()],
  define: { __CLIENT_VERSION__: JSON.stringify(clientVersion) },
  build: { outDir: 'dist' },
  server: {
    port: 3000,
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      }
    }
  }
})
