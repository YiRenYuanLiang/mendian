'use client'

import * as React from 'react'
import { X } from 'lucide-react'

import { cn } from '@/lib/utils'

type Props = {
  open: boolean
  onClose: () => void
  title?: React.ReactNode
  /** 标题下的说明文字 */
  description?: React.ReactNode
  children: React.ReactNode
  /** 底部固定操作区：按钮等 */
  footer?: React.ReactNode
  /** 桌面端宽度，默认 max-w-lg */
  maxWidthClassName?: string
  className?: string
}

/**
 * iOS 底部面板（Sheet）：
 * 手机上从底部滑入、顶部圆角 + 抓手条；桌面端居中显示为圆角卡片。
 * 内部内容超出时自身滚动，背景页面锁定滚动；按 Esc 关闭。
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidthClassName = 'sm:max-w-lg',
  className,
}: Props) {
  // 按 Esc 关闭
  React.useEffect(() => {
    if (!open) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  // 打开时锁住背景滚动
  React.useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        className="ios-animate-fade absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'ios-shadow-pop relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl bg-card',
          'ios-animate-sheet sm:ios-animate-scale sm:rounded-3xl',
          maxWidthClassName,
          className,
        )}
      >
        {/* 抓手条：iOS 底部面板的标志性元素，仅手机显示 */}
        <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border sm:hidden" />

        {title && (
          <div className="flex shrink-0 items-start gap-3 px-5 pb-3 pt-3 sm:px-6 sm:pt-5">
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
              {description && (
                <p className="mt-1 text-xs text-muted-foreground">{description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="ios-press -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary/80 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">{children}</div>

        {footer && (
          <div className="shrink-0 border-t border-border/60 px-5 py-3 sm:px-6">{footer}</div>
        )}
      </div>
    </div>
  )
}
