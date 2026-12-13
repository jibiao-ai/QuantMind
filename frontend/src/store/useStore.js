import { create } from 'zustand'
import { getThemeMode, resolveTheme, setThemeMode } from '../lib/theme'

const useStore = create((set, get) => ({
  // Auth
  token: localStorage.getItem('token') || null,
  user: JSON.parse(localStorage.getItem('user') || 'null'),
  isAuthenticated: !!localStorage.getItem('token'),
  
  setAuth: (token, user) => {
    localStorage.setItem('token', token)
    localStorage.setItem('user', JSON.stringify(user))
    set({ token, user, isAuthenticated: true })
  },
  
  logout: () => {
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    set({ token: null, user: null, isAuthenticated: false })
  },

  // Theme：light / dark / system；resolvedTheme 是当前实际生效的 light | dark（图表等需要读取具体色值的组件订阅它）
  themeMode: getThemeMode(),
  resolvedTheme: resolveTheme(),
  setTheme: (mode) => set({ themeMode: mode, resolvedTheme: setThemeMode(mode) }),
  syncTheme: (resolved) => set({ resolvedTheme: resolved }),

  // Navigation
  // 记住上次所在页面（刷新后回到原处）
  currentPage: localStorage.getItem('qm_page') || 'dashboard',
  setCurrentPage: (page) => { localStorage.setItem('qm_page', page); set({ currentPage: page, mobileMenuOpen: false }) },

  // Sidebar
  sidebarCollapsed: localStorage.getItem('qm_sidebar') === '1',
  toggleSidebar: () => set(state => { localStorage.setItem('qm_sidebar', state.sidebarCollapsed ? '0' : '1'); return { sidebarCollapsed: !state.sidebarCollapsed } }),

  // Mobile
  mobileMenuOpen: false,
  setMobileMenuOpen: (open) => set({ mobileMenuOpen: open }),
  toggleMobileMenu: () => set(state => ({ mobileMenuOpen: !state.mobileMenuOpen })),
}))

// 仅开发模式：供截图/调试脚本跳转页面（生产构建会被摇树移除）
if (import.meta.env.DEV && typeof window !== 'undefined') window.__go = (k) => useStore.getState().setCurrentPage(k)

export default useStore
