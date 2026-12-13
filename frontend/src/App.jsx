import { useEffect } from 'react'
import { BrowserRouter, HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import useStore from './store/useStore'
import LoginPage from './pages/LoginPage'
import MainLayout from './components/MainLayout'
import { isClientApp } from './services/api'
import { watchSystemTheme } from './lib/theme'

function App() {
  const { isAuthenticated, syncTheme } = useStore()
  // 客户端(file:// 加载)没有服务端路由回退，必须用 HashRouter
  const Router = isClientApp() ? HashRouter : BrowserRouter

  // 跟随系统时，系统主题变化立即生效
  useEffect(() => watchSystemTheme(syncTheme), [syncTheme])

  return (
    <Router>
      {/* 背景柔光球：固定在最底层，日夜各一套颜色 */}
      <div className="ambient" aria-hidden><i className="o1" /><i className="o2" /><i className="o3" /></div>
      <Toaster position="top-right" toastOptions={{ className: 'toast-surface' }} />
      <Routes>
        <Route path="/login" element={isAuthenticated ? <Navigate to="/" /> : <LoginPage />} />
        <Route path="/*" element={isAuthenticated ? <MainLayout /> : <Navigate to="/login" />} />
      </Routes>
    </Router>
  )
}

export default App
