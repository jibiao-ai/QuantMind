import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '../../lib/utils'

// 分段控件（参考 DawnUI Elastic Tab Bar）：选中块按弹簧曲线滑到目标项，宽度同步变化。
// options: [{ value, label, icon?: LucideIcon, title? }]
// size: 'sm'(32) | 'md'(36)；iconOnly 只显示图标（名称放 title / aria-label）
export default function Segmented({ options, value, onChange, size = 'sm', iconOnly = false, className, ariaLabel, role = 'tablist', fill = false }) {
  const ref = useRef(null)
  const [thumb, setThumb] = useState({ x: 0, w: 0, ready: false })

  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const measure = () => {
      const el = root.querySelector(`[data-value="${CSS.escape(String(value))}"]`)
      if (!el) return setThumb((t) => ({ ...t, w: 0 }))
      setThumb({ x: el.offsetLeft, w: el.offsetWidth, ready: true })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    return () => ro.disconnect()
  }, [value, options.length])

  const itemRole = role === 'radiogroup' ? 'radio' : 'tab'
  const selAttr = role === 'radiogroup' ? 'aria-checked' : 'aria-selected'

  return (
    <div ref={ref} role={role} aria-label={ariaLabel} className={cn('seg', fill && 'flex w-full', size === 'md' ? 'h-9' : 'h-8', className)}>
      <span
        aria-hidden
        className="seg-thumb"
        style={{ width: thumb.w, transform: `translateX(${thumb.x - 4}px)`, left: 4, opacity: thumb.w ? 1 : 0, transition: thumb.ready ? undefined : 'none' }}
      />
      {options.map((o) => {
        const Icon = o.icon
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role={itemRole}
            data-value={o.value}
            {...{ [selAttr]: active }}
            aria-label={iconOnly ? o.label : undefined}
            title={o.title || (iconOnly ? o.label : undefined)}
            onClick={() => onChange?.(o.value)}
            className={cn('seg-item press', fill && 'flex-1', iconOnly && 'px-2')}
          >
            {Icon && <Icon size={16} className="shrink-0" />}
            {!iconOnly && <span className="truncate">{o.label}</span>}
          </button>
        )
      })}
    </div>
  )
}
