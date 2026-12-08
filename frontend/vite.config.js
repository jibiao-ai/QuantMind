import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// CLIENT_BUILD=1：给 Electron(file://) / Capacitor 打包，资源必须用相对路径
const isClient = process.env.CLIENT_BUILD === '1'

export default defineConfig({
  base: isClient ? './' : '/',
  plugins: [react()],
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
