import { cn } from '../../lib/utils'

// 弹性开关（参考 DawnUI Elastic Toggle）：按下时拇指拉长，松开按弹簧曲线回弹
export function Switch({ checked, onCheckedChange, disabled, className, ...props }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      data-state={checked ? 'checked' : 'unchecked'}
      disabled={disabled}
      onClick={() => onCheckedChange?.(!checked)}
      className={cn('qm-switch disabled:cursor-not-allowed disabled:opacity-50', className)}
      {...props}
    >
      <span className="thumb" />
    </button>
  )
}

// 弹跳点加载（参考 DawnUI Loader）
export function Dots({ className }) {
  return <span className={cn('qm-dots', className)} aria-label="加载中"><i /><i /><i /></span>
}

export default Switch
