import * as React from 'react'
import { ChevronRight } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * 分组列表：浅蓝底上的白色圆角面板，行与行之间用极淡分隔线。
 */

/** 分组：可选的组标题 + 一张面板。 */
export function ListGroup({
  title,
  footer,
  children,
  className,
}: {
  title?: React.ReactNode
  footer?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn('space-y-1.5', className)}>
      {title && (
        <h3 className="px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {title}
        </h3>
      )}
      <div className="ios-shadow divide-y divide-border/60 overflow-hidden rounded-3xl bg-card">
        {children}
      </div>
      {footer && <p className="px-3 text-xs text-muted-foreground">{footer}</p>}
    </section>
  )
}

type RowProps = {
  /** 左侧图标 */
  icon?: React.ComponentType<{ className?: string }>
  /** 图标底色，默认灰底 */
  iconClassName?: string
  title: React.ReactNode
  /** 标题下的次要说明 */
  subtitle?: React.ReactNode
  /** 右侧值文字 */
  value?: React.ReactNode
  /** 右侧自定义内容（开关、徽标等） */
  trailing?: React.ReactNode
  /** 点击后是否显示右箭头 */
  chevron?: boolean
  onClick?: () => void
  className?: string
}

/** 列表行：左图标 + 标题/副标题 + 右侧值 + 可选箭头。 */
export function ListRow({
  icon: Icon,
  iconClassName,
  title,
  subtitle,
  value,
  trailing,
  chevron,
  onClick,
  className,
}: RowProps) {
  const interactive = Boolean(onClick)
  const Comp = interactive ? 'button' : 'div'

  return (
    <Comp
      {...(interactive ? { type: 'button' as const, onClick } : {})}
      className={cn(
        'flex w-full items-center gap-3 px-4 py-3 text-left',
        interactive && 'ios-press hover:bg-secondary/40',
        className,
      )}
    >
      {Icon && (
        <span
          className={cn(
            'icon-tile h-9 w-9 bg-secondary text-muted-foreground',
            iconClassName,
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        {subtitle && (
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{subtitle}</span>
        )}
      </span>
      {value !== undefined && (
        <span className="shrink-0 text-sm text-muted-foreground">{value}</span>
      )}
      {trailing}
      {chevron && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />}
    </Comp>
  )
}
