import * as React from 'react'
import { Inbox } from 'lucide-react'

import { cn } from '@/lib/utils'

type Props = {
  title: React.ReactNode
  description?: React.ReactNode
  icon?: React.ComponentType<{ className?: string }>
  action?: React.ReactNode
  className?: string
}

/** 空状态：白色圆角面板 + 浅蓝圆形图标底，替代各页面各写一套。 */
export function EmptyState({ title, description, icon: Icon = Inbox, action, className }: Props) {
  return (
    <div
      className={cn(
        'ios-shadow flex flex-col items-center justify-center gap-2 rounded-3xl bg-card px-6 py-12 text-center',
        className,
      )}
    >
      <div className="mb-1 flex h-14 w-14 items-center justify-center rounded-2xl bg-candy-blue-soft">
        <Icon className="h-7 w-7 text-primary" />
      </div>
      <p className="text-base font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}
