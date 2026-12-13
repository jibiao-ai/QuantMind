import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../../lib/utils'

// 玻璃下拉（替代原生下拉框）：触发器为凹陷胶囊，浮层为 L2 玻璃，通过 Portal 渲染到 body（避免嵌套模糊）
// options: [{ value, label }]；Radix 不允许空字符串 value，这里用 __all__ 代替 '' 再转换回来
const EMPTY = '__all__'

export default function Select({ value, onChange, options, placeholder = '请选择', className, size = 'md', ariaLabel }) {
  const v = value === '' || value == null ? EMPTY : String(value)
  return (
    <SelectPrimitive.Root value={v} onValueChange={(x) => onChange?.(x === EMPTY ? '' : x)}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          'field press inline-flex items-center justify-between gap-2 text-left',
          size === 'sm' ? '!h-8 !px-3 text-xs' : '',
          className
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon asChild>
          <ChevronDown size={16} className="shrink-0 text-fg-subtle" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={8}
          className="glass-overlay z-[60] max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden p-1 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <SelectPrimitive.Viewport>
            {options.map((o) => {
              const ov = o.value === '' ? EMPTY : String(o.value)
              return (
                <SelectPrimitive.Item
                  key={ov}
                  value={ov}
                  className="relative flex h-9 cursor-pointer select-none items-center rounded-xl pl-8 pr-3 text-sm outline-none transition-colors data-[highlighted]:bg-primary/10 data-[highlighted]:text-primary-text data-[state=checked]:font-medium"
                >
                  <SelectPrimitive.ItemIndicator className="absolute left-2 flex items-center">
                    <Check size={16} />
                  </SelectPrimitive.ItemIndicator>
                  <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                </SelectPrimitive.Item>
              )
            })}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
