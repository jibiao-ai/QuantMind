import * as React from 'react'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import { cn } from '../../lib/utils'

// 同心圆角：轨道 r8 + 内边距 4 → 滑块 r4
const Tabs = TabsPrimitive.Root

const TabsList = React.forwardRef(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn('seg inline-flex h-9 items-center justify-center text-muted-foreground', className)}
    {...props}
  />
))
TabsList.displayName = 'TabsList'

const TabsTrigger = React.forwardRef(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      'press inline-flex h-full items-center justify-center whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors ' +
      'focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 ' +
      'data-[state=active]:bg-glass-raised data-[state=active]:text-foreground data-[state=active]:shadow-glass',
      className
    )}
    {...props}
  />
))
TabsTrigger.displayName = 'TabsTrigger'

const TabsContent = React.forwardRef(({ className, ...props }, ref) => (
  <TabsPrimitive.Content ref={ref} className={cn('mt-4 focus-visible:outline-none', className)} {...props} />
))
TabsContent.displayName = 'TabsContent'

export { Tabs, TabsList, TabsTrigger, TabsContent }
