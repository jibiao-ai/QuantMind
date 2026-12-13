import { useState } from 'react'
import { Check } from 'lucide-react'
import { BRAND_PRESETS, getBrandColor, setBrandColor } from '../lib/theme'
import { cn } from '../lib/utils'

// 品牌色预设（运行时切换，仅保存在本机）：圆点按下回弹，选中显示对勾
export default function BrandPicker({ className }) {
  const [cur, setCur] = useState(getBrandColor().toUpperCase())
  return (
    <div role="radiogroup" aria-label="主题色" className={cn('flex items-center justify-between px-2', className)}>
      <span className="text-xs text-fg-subtle">主题色</span>
      <div className="flex gap-2">
        {BRAND_PRESETS.map((p) => {
          const on = cur === p.hex.toUpperCase()
          return (
            <button
              key={p.key}
              role="radio"
              aria-checked={on}
              aria-label={p.label}
              title={p.label}
              onClick={() => { setBrandColor(p.hex); setCur(p.hex.toUpperCase()) }}
              className={cn('press flex size-5 items-center justify-center rounded-full transition-transform duration-300 ease-spring', on ? 'scale-110' : '' /* design-ignore: 选中色块弹簧放大 */)}
              style={{ background: p.hex, boxShadow: on ? '0 0 0 2px rgb(var(--background)), 0 0 0 4px ' + p.hex : 'inset 0 1px 0 rgb(255 255 255 / .35)' }} // design-ignore: 预设色本身就是展示内容
            >
              {on && <Check size={16} strokeWidth={3} className="scale-75 text-on-color" style={{ color: 'rgb(255 255 255)' }} /> /* design-ignore: 预设色块上固定白色对勾 */}
            </button>
          )
        })}
      </div>
    </div>
  )
}
