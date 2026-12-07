import * as React from 'react'

import { cn } from '@/lib/utils'

type Props = {
  title: React.ReactNode
  description?: React.ReactNode
  /** 右侧操作区：按钮、筛选器等 */
  actions?: React.ReactNode
  /**
   * 操作区在手机上整体隐藏。
   * 用于内容本身已对移动端做降级（如工作台的刷新按钮改用下拉手势）的场景，
   * 避免留下一个 0 高度却仍占 flex 间距的空行。
   */
  hideActionsOnMobile?: boolean
  className?: string
}

/**
 * iOS 大标题（Large Title）：字重更重、字距更紧，
 * 与 iOS「设置」「信息」等页面的标题观感一致。
 */
export function PageHeader({
  title,
  description,
  actions,
  hideActionsOnMobile,
  className,
}: Props) {
  return (
    <div
      className={cn(
        'flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between',
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && (
        <div
          className={cn(
            'flex shrink-0 flex-wrap items-center gap-2',
            hideActionsOnMobile && 'hidden sm:flex',
          )}
        >
          {actions}
        </div>
      )}
    </div>
  )
}

/** 页面内的分节标题。 */
export function SectionTitle({
  children,
  className,
  actions,
}: {
  children: React.ReactNode
  className?: string
  actions?: React.ReactNode
}) {
  return (
    <div className={cn('flex items-center justify-between gap-2', className)}>
      <h2 className="text-base font-semibold">{children}</h2>
      {actions}
    </div>
  )
}
