import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

// shadcn/ui 标准工具：合并 className 并解决 Tailwind 冲突
export function cn(...inputs) {
  return twMerge(clsx(inputs))
}
