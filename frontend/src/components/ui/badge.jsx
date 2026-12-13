import * as React from 'react'
import { cva } from 'class-variance-authority'
import { cn } from '../../lib/utils'

// 高 24、圆角 4、1px 同色淡边框；颜色全部来自主题变量
const badgeVariants = cva(
  'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'border-primary/20 bg-primary/10 text-primary',
        solid: 'border-transparent bg-primary text-primary-foreground',
        secondary: 'border-border bg-secondary text-secondary-foreground',
        outline: 'border-border text-foreground',
        up: 'border-up/20 bg-up/10 text-up',
        down: 'border-down/20 bg-down/10 text-down',
        warn: 'border-warn/20 bg-warn/10 text-warn',
        destructive: 'border-destructive/20 bg-destructive/10 text-destructive',
      },
    },
    defaultVariants: { variant: 'default' },
  }
)

function Badge({ className, variant, ...props }) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />
}

export { Badge, badgeVariants }
