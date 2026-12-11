import * as React from 'react'
import * as AvatarPrimitive from '@radix-ui/react-avatar'
import { cn } from '../../lib/utils'

// 头像统一 32 × 32、圆角 8（与图标容器同一套尺寸）
const Avatar = React.forwardRef(({ className, ...props }, ref) => (
  <AvatarPrimitive.Root ref={ref} className={cn('relative flex size-8 shrink-0 overflow-hidden rounded-md', className)} {...props} />
))
Avatar.displayName = 'Avatar'
const AvatarFallback = React.forwardRef(({ className, ...props }, ref) => (
  <AvatarPrimitive.Fallback
    ref={ref}
    className={cn('flex size-full items-center justify-center rounded-md border border-primary/20 bg-primary/10 text-sm font-semibold text-primary', className)}
    {...props}
  />
))
AvatarFallback.displayName = 'AvatarFallback'

export { Avatar, AvatarFallback }
