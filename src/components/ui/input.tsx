import * as React from 'react'

import { cn } from '@/lib/utils'

/**
 * 胶囊输入框：浅底、无描边、聚焦时蓝色光环。
 * 高度保持 h-10，与既有表单布局一致。
 */
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      className={cn(
        'flex h-10 w-full rounded-full border border-transparent bg-muted px-4 py-2 text-sm transition-colors placeholder:text-muted-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:bg-secondary/50 disabled:opacity-60',
        className,
      )}
      {...props}
    />
  ),
)
Input.displayName = 'Input'

export { Input }
