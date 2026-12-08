import { BrowserRouter, HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import useStore from './store/useStore'
import LoginPage from './pages/LoginPage'
import MainLayout from './components/MainLayout'
import { isClientApp } from './services/api'

function App() {
  const { isAuthenticated } = useStore()
  // 客户端(file:// 加载)没有服务端路由回退，必须用 HashRouter
  const Router = isClientApp() ? HashRouter : BrowserRouter

  return (
    <Router>
      <Toaster position="top-right" toastOptions={{
        style: { background: '#FFFFFF', color: '#1A1A2E', border: '1px solid #E5E7EB', boxShadow: '0 10px 25px rgba(0,0,0,0.1)' }
      }} />
      <Routes>
        <Route path="/login" element={isAuthenticated ? <Navigate to="/" /> : <LoginPage />} />
        <Route path="/*" element={isAuthenticated ? <MainLayout /> : <Navigate to="/login" />} />
      </Routes>
    </Router>
  )
}

export default App
