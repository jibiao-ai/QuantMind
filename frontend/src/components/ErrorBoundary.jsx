import { Component } from 'react'
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react'

// 页面级错误边界：切换页面（resetKey 变化）时自动复位，避免一个页面出错后其他页面也打不开
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidUpdate(prev) {
    if (this.state.hasError && prev.resetKey !== this.props.resetKey) this.setState({ hasError: false, error: null })
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary] Component error:', error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full min-h-[400px] items-center justify-center p-4">
          <div className="glass-card rise max-w-md p-8 text-center">
            <span className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-warning/15 text-warning-text">
              <AlertTriangle size={24} />
            </span>
            <h3 className="mb-2 text-lg font-semibold">页面加载异常</h3>
            <p className="mb-4 text-sm text-fg-muted">组件渲染出错，可重试或刷新页面。</p>
            <p className="mb-6 overflow-hidden text-ellipsis rounded-full bg-sunken px-4 py-2 font-mono text-xs text-fg-subtle">
              {this.state.error?.message || '未知错误'}
            </p>
            <div className="flex justify-center gap-2">
              <button
                onClick={() => this.setState({ hasError: false, error: null })}
                className="btn-default press flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium"
              >
                <RotateCcw size={16} /> 重试
              </button>
              <button
                onClick={() => window.location.reload()}
                className="btn-primary press flex h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold"
              >
                <RefreshCw size={16} /> 刷新页面
              </button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
