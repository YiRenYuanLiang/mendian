import * as React from 'react'
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react'

import { cn } from '@/lib/utils'

export type AlertVariant = 'info' | 'success' | 'warning' | 'danger'

const VARIANT_CLASS: Record<AlertVariant, string> = {
  info: 'bg-info-soft text-info',
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
}

const VARIANT_ICON: Record<AlertVariant, React.ComponentType<{ className?: string }>> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
}

type Props = {
  variant?: AlertVariant
  title?: React.ReactNode
  children?: React.ReactNode
  className?: string
  /** 关闭按钮，点击后隐藏；不传则常驻 */
  onDismiss?: () => void
}

/** 提示条：浅色圆角块、无描边、图标与文字同色。 */
export function Alert({ variant = 'info', title, children, className, onDismiss }: Props) {
  const Icon = VARIANT_ICON[variant]
  return (
    <div
      role={variant === 'danger' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm',
        VARIANT_CLASS[variant],
        className,
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5', 'break-words')}>{children}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 rounded-full px-1.5 text-xs opacity-60 transition-opacity hover:opacity-100"
          aria-label="关闭提示"
        >
          ✕
        </button>
      )}
    </div>
  )
}
