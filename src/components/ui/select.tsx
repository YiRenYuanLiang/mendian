import * as React from 'react'

import { cn } from '@/lib/utils'

/** 原生下拉：样式与 Input 一致，移动端会调用系统选择器（iOS 上是底部滚轮）。 */
const Select = React.forwardRef<HTMLSelectElement, React.ComponentProps<'select'>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'flex h-10 w-full rounded-full border border-transparent bg-muted px-4 py-2 text-sm transition-colors focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:bg-secondary/50 disabled:opacity-60',
        className,
      )}
      {...props}
    />
  ),
)
Select.displayName = 'Select'

export { Select }
