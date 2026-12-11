import { useState, useEffect, useRef, useCallback } from 'react'
import { getTodayPicks } from '../services/api'
import { Megaphone, X, Target, Eye, TrendingUp, ChevronRight, Sparkles, ExternalLink } from 'lucide-react'

export default function TodayPicksPopup() {
  const [picks, setPicks] = useState([])
  const [visible, setVisible] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [currentIdx, setCurrentIdx] = useState(0)
  const scrollRef = useRef(null)
  const timerRef = useRef(null)

  // Load today's picks
  const loadPicks = useCallback(async () => {
    try {
      const res = await getTodayPicks()
      if (res?.code === 0 && res.data?.items?.length > 0) {
        setPicks(res.data.items)
        // Only show if not dismissed in this session
        const dismissKey = `picks_dismissed_${res.data.date}`
        if (!sessionStorage.getItem(dismissKey)) {
          setVisible(true)
        }
      }
    } catch (e) {
      console.error('Failed to load today picks:', e)
    }
  }, [])

  useEffect(() => {
    loadPicks()
    // Refresh every 5 minutes
    const interval = setInterval(loadPicks, 5 * 60 * 1000)
    return () => clearInterval(interval)
  }, [loadPicks])

  // Auto-scroll through picks
  useEffect(() => {
    if (!visible || picks.length <= 1) return
    timerRef.current = setInterval(() => {
      setCurrentIdx(prev => (prev + 1) % picks.length)
    }, 5000)
    return () => clearInterval(timerRef.current)
  }, [visible, picks.length])

  // Scroll to current pick
  useEffect(() => {
    if (scrollRef.current) {
      const cards = scrollRef.current.children
      if (cards[currentIdx]) {
        cards[currentIdx].scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' })
      }
    }
  }, [currentIdx])

  const handleDismiss = () => {
    setVisible(false)
    setDismissed(true)
    const today = new Date().toISOString().slice(0, 10)
    sessionStorage.setItem(`picks_dismissed_${today}`, '1')
  }

  const handleReopen = () => {
    const today = new Date().toISOString().slice(0, 10)
    sessionStorage.removeItem(`picks_dismissed_${today}`)
    setVisible(true)
    setDismissed(false)
  }

  if (picks.length === 0) return null

  // Minimized floating button when dismissed
  if (!visible && dismissed) {
    return (
      <button onClick={handleReopen}
        className="fixed bottom-6 right-6 z-50 flex size-12 items-center justify-center rounded-xl border border-warn/30 bg-warn text-on-color transition-colors hover:bg-warn/90"
        title="查看今日推荐">
        <Megaphone size={24} />
      </button>
    )
  }

  if (!visible) return null

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 pointer-events-none">
      <div className="pointer-events-auto mx-auto max-w-4xl px-4 pb-4">
        {/* Main popup card */}
        <div className="overflow-hidden rounded-2xl border border-border-strong bg-popover text-popover-foreground">

          {/* Header */}
          <div className="flex items-center justify-between border-b bg-warn/10 px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-md bg-warn text-on-color">
                <Megaphone size={16} />
              </div>
              <div>
                <span className="flex items-center gap-2 text-sm font-bold text-foreground">
                  <Sparkles size={16} className="text-warn" />
                  今日推荐 · {picks.length} 只精选
                </span>
              </div>
              {/* Dot indicators */}
              {picks.length > 1 && (
                <div className="flex items-center gap-1 ml-3">
                  {picks.map((_, i) => (
                    <button key={i} onClick={() => setCurrentIdx(i)}
                      className={`size-2 rounded-full transition-all ${
                        i === currentIdx ? 'w-4 bg-warn' : 'bg-muted-foreground/40 hover:bg-muted-foreground/60'
                      }`} />
                  ))}
                </div>
              )}
            </div>
            <button onClick={handleDismiss}
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
              <X size={16} />
            </button>
          </div>

          {/* Scrolling content */}
          <div ref={scrollRef} className="flex overflow-x-hidden">
            {picks.map((pick, idx) => (
              <div key={pick.id}
                className={`w-full flex-shrink-0 px-4 py-3 transition-opacity duration-500 ${
                  idx === currentIdx ? 'opacity-100' : 'opacity-0 absolute'
                }`}
                style={{ display: idx === currentIdx ? 'block' : 'none' }}>

                {/* Stock name row */}
                <div className="flex items-center gap-3 mb-3">
                  <div className="flex size-10 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
                    {pick.name?.[0] || 'S'}
                  </div>
                  <div className="flex-1">
                    <h4 className="text-base font-bold text-foreground">{pick.name}
                      <span className="ml-2 text-xs font-normal text-muted-foreground">{pick.code}</span>
                    </h4>
                  </div>
                  <div className="text-xs text-muted-foreground">{pick.pick_date}</div>
                </div>

                {/* Price ranges */}
                <div className="grid grid-cols-2 gap-3 mb-3">
                  <div className="rounded-lg border border-blue-500/20 bg-blue-500/10 p-3">
                    <div className="mb-1 flex items-center gap-2 text-xs font-medium text-blue-500">
                      <Eye size={16} /> 建议关注区间
                    </div>
                    <p className="text-sm font-bold text-blue-700">
                      {pick.attention_low > 0 ? `${pick.attention_low.toFixed(2)} ~ ${pick.attention_high.toFixed(2)}` : '---'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-up/20 bg-up/10 p-3">
                    <div className="mb-1 flex items-center gap-2 text-xs font-medium text-up">
                      <Target size={16} /> 目标区间
                    </div>
                    <p className="text-sm font-bold text-red-700">
                      {pick.target_low > 0 ? `${pick.target_low.toFixed(2)} ~ ${pick.target_high.toFixed(2)}` : '---'}
                    </p>
                  </div>
                </div>

                {/* Reason */}
                {pick.reason && (
                  <div className="rounded-lg border bg-secondary px-3 py-2">
                    <p className="flex items-start gap-2 text-xs leading-4 text-muted-foreground">
                      <span className="icon-lead lh-12"><TrendingUp size={16} className="text-warn" /></span>
                      {pick.reason}
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Footer with navigation hint */}
          {picks.length > 1 && (
            <div className="border-t border-border px-4 py-2 text-center">
              <span className="text-xs text-muted-foreground">
                自动轮播 · 点击圆点切换 · {currentIdx + 1}/{picks.length}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
