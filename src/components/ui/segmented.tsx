'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'

export type SegmentedOption<T extends string = string> = {
  value: T
  label: React.ReactNode
  /** 右侧小字计数，如「在库 8」 */
  badge?: React.ReactNode
}

type Props<T extends string = string> = {
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  className?: string
  size?: 'sm' | 'default'
  'aria-label'?: string
}

/**
 * 分段控制器：浅蓝胶囊轨道 + 白色滑块。
 * 适合 2–5 个互斥选项（状态、门店、视图切换）。
 * 选项过多时应改用下拉或标签栏。
 */
export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  className,
  size = 'default',
  'aria-label': ariaLabel,
}: Props<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex w-full items-center gap-0.5 rounded-full bg-secondary p-1',
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'ios-press flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-all',
              size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-3 text-sm',
              active
                ? 'bg-card text-primary shadow-[0_2px_8px_rgba(59,158,255,0.2)]'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span className="truncate">{opt.label}</span>
            {opt.badge !== undefined && (
              <span
                className={cn(
                  'shrink-0 text-[11px]',
                  active ? 'text-muted-foreground' : 'text-muted-foreground/70',
                )}
              >
                {opt.badge}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
