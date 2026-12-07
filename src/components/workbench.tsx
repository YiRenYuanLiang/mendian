import Link from 'next/link'
import { ChevronRight, type LucideIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

/**
 * 工作台专用展示组件。
 * 全部是服务端可渲染的纯展示件（无 'use client'），由 page.tsx 直接调用。
 */

export type Tone =
  | 'default'
  | 'profit'
  | 'loss'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  /* 糖果色：只表示「这是哪一类指标」，不承担金额涨跌语义 */
  | 'pink'
  | 'amber'
  | 'mint'
  | 'indigo'
  | 'cyan'

/** 金额口径下「盈利红、亏损绿」，与系统内其他页面保持一致。 */
function amountToneClass(tone?: Tone): string {
  if (tone === 'profit') return 'text-red-600'
  if (tone === 'loss') return 'text-green-600'
  return ''
}

/**
 * 图标底色与前景色。报表页的指标卡也复用这一套，避免两处配色走偏。
 * 用糖果色块（浅底 + 同色系图标），与设计稿的图标块一致。
 */
export const ICON_TONE: Record<Tone, string> = {
  default: 'bg-secondary text-muted-foreground',
  profit: 'bg-candy-pink-soft text-candy-pink',
  loss: 'bg-candy-mint-soft text-candy-mint',
  info: 'bg-candy-blue-soft text-candy-blue',
  success: 'bg-candy-mint-soft text-candy-mint',
  warning: 'bg-candy-amber-soft text-candy-amber',
  danger: 'bg-danger-soft text-danger',
  pink: 'bg-candy-pink-soft text-candy-pink',
  amber: 'bg-candy-amber-soft text-candy-amber',
  mint: 'bg-candy-mint-soft text-candy-mint',
  indigo: 'bg-candy-indigo-soft text-candy-indigo',
  cyan: 'bg-candy-cyan-soft text-candy-cyan',
}

/** 分节容器：标题 + 右侧操作 + 内容。 */
export function Section({
  title,
  action,
  children,
  className,
}: {
  title: React.ReactNode
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn('space-y-2.5 sm:space-y-3', className)}>
      <div className="flex items-end justify-between gap-2 px-0.5">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** 进度条：用于占比、达成率、排行等。 */
export function Meter({
  value,
  tone = 'info',
  className,
}: {
  /** 0–100 */
  value: number
  tone?: Tone
  className?: string
}) {
  const pct = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0
  const bar =
    tone === 'danger'
      ? 'bg-danger'
      : tone === 'warning'
        ? 'bg-warning'
        : tone === 'success'
          ? 'bg-success'
          : 'bg-primary'
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-secondary', className)}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className={cn('h-full rounded-full', bar)} style={{ width: `${pct}%` }} />
    </div>
  )
}

/** 指标卡：图标 + 标签 + 大数字 + 说明，可选整卡跳转。 */
export function MetricCard({
  icon: Icon,
  iconTone = 'default',
  label,
  value,
  hint,
  tone,
  href,
  footer,
  className,
}: {
  icon?: LucideIcon
  iconTone?: Tone
  label: React.ReactNode
  value: React.ReactNode
  hint?: React.ReactNode
  tone?: Tone
  href?: string
  footer?: React.ReactNode
  className?: string
}) {
  const body = (
    <Card
      className={cn(
        'h-full p-3.5 sm:p-5',
        href && 'ios-press transition-colors hover:bg-secondary/25',
        className,
      )}
    >
      <div className="flex items-start gap-2.5 sm:gap-3">
        {Icon && (
          <span
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:h-9 sm:w-9',
              ICON_TONE[iconTone],
            )}
          >
            <Icon className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p
            className={cn(
              'mt-0.5 text-xl font-semibold tracking-tight tabular-nums sm:mt-1 sm:text-2xl',
              amountToneClass(tone),
            )}
          >
            {value}
          </p>
          {hint && (
            <p className="mt-1 text-xs leading-snug text-muted-foreground sm:leading-relaxed">
              {hint}
            </p>
          )}
        </div>
      </div>
      {footer && <div className="mt-2.5 sm:mt-3">{footer}</div>}
    </Card>
  )

  if (!href) return body
  return (
    <Link href={href} className="block rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      {body}
    </Link>
  )
}

export type QuickAction = {
  href: string
  label: string
  icon: LucideIcon
  tone?: Tone
}

/** 快捷入口：手机上三列、桌面上六列的图标网格。 */
export function QuickActions({ items }: { items: QuickAction[] }) {
  if (items.length === 0) return null
  return (
    <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
      {items.map((it) => {
        const Icon = it.icon
        return (
          <Link
            key={it.href}
            href={it.href}
            className="ios-press ios-shadow flex flex-col items-center gap-2 rounded-2xl bg-card px-2 py-3.5 text-center transition-colors hover:bg-secondary/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span
              className={cn(
                'flex h-10 w-10 items-center justify-center rounded-2xl',
                ICON_TONE[it.tone ?? 'info'],
              )}
            >
              <Icon className="h-5 w-5" />
            </span>
            <span className="text-xs font-medium leading-tight">{it.label}</span>
          </Link>
        )
      })}
    </div>
  )
}

/** 卡片式表头：标题 + 说明 + 右侧「查看全部」。 */
export function PanelCard({
  title,
  description,
  action,
  children,
  className,
  contentClassName,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
  contentClassName?: string
}) {
  return (
    <Card className={cn('overflow-hidden', className)}>
      <div className="flex items-start justify-between gap-3 px-4 pt-3.5 pb-2 sm:px-5 sm:pt-5">
        <div className="min-w-0">
          <h3 className="text-base font-semibold tracking-tight">{title}</h3>
          {/* 副标题是补充说明，手机上省略以压缩卡片高度，把首屏留给内容 */}
          {description && (
            <p className="mt-1 hidden text-xs leading-relaxed text-muted-foreground sm:block">
              {description}
            </p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className={cn('px-4 pb-3.5 sm:px-5 sm:pb-5', contentClassName)}>{children}</div>
    </Card>
  )
}

/** 「查看全部」文字链接。 */
export function MoreLink({ href, children = '查看全部' }: { href: string; children?: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-0.5 text-xs font-medium text-info hover:underline"
    >
      {children}
      <ChevronRight className="h-3.5 w-3.5" />
    </Link>
  )
}

/** 移动端列表行：标题 + 右侧主数值 + 底部辅助信息。 */
export function MobileRow({
  title,
  subtitle,
  value,
  valueTone,
  meta,
  children,
}: {
  title: React.ReactNode
  subtitle?: React.ReactNode
  value?: React.ReactNode
  valueTone?: Tone
  meta?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <div className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{title}</p>
          {subtitle && <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {value !== undefined && (
          <p
            className={cn(
              'shrink-0 text-sm font-semibold tabular-nums',
              amountToneClass(valueTone),
            )}
          >
            {value}
          </p>
        )}
      </div>
      {meta && <p className="mt-1 text-xs text-muted-foreground">{meta}</p>}
      {children && <div className="mt-2">{children}</div>}
    </div>
  )
}

/** 分隔列表容器：iOS inset grouped 外观。 */
export function RowList({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('divide-y divide-border/60 overflow-hidden rounded-xl bg-secondary/25', className)}>
      {children}
    </div>
  )
}

/** 名次徽章：前三名带底色。 */
export function RankBadge({ rank }: { rank: number }) {
  const cls =
    rank === 1
      ? 'bg-warning-soft text-warning'
      : rank === 2
        ? 'bg-secondary text-foreground'
        : rank === 3
          ? 'bg-danger-soft text-danger'
          : 'bg-secondary/60 text-muted-foreground'
  return (
    <span
      className={cn(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
        cls,
      )}
    >
      {rank}
    </span>
  )
}

/** 库龄徽标：越久越警示。 */
export function AgeBadge({ days }: { days: number }) {
  const variant = days > 180 ? 'danger' : days > 120 ? 'warning' : 'secondary'
  return <Badge variant={variant}>{days} 天</Badge>
}

/** 空态占位。 */
export function EmptyHint({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>
}

/**
 * 环比徽标：与上一周期相比的涨跌。
 * 金额口径下沿用系统约定（涨红跌绿），并在箭头方向上给出直观提示。
 */
export function DeltaBadge({
  current,
  previous,
  label = '较昨日',
}: {
  current: number
  previous: number
  label?: string
}) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null
  if (previous === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        {label} —
      </span>
    )
  }
  const diff = current - previous
  const pctVal = (diff / Math.abs(previous)) * 100
  const up = diff >= 0
  const cls = up ? 'text-red-600' : 'text-green-600'
  const arrow = up ? '↑' : '↓'
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium tabular-nums', cls)}>
      <span aria-hidden>{arrow}</span>
      {Math.abs(pctVal).toFixed(1)}%
      <span className="font-normal text-muted-foreground">{label}</span>
    </span>
  )
}

/**
 * 首屏总览卡：把最关键的经营指标集中到一屏，减少向下滑动。
 * 左侧主数值 + 右侧环比，中间用细分割线分组。
 */
export function OverviewCard({
  title,
  description,
  items,
  footer,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  items: {
    label: React.ReactNode
    value: React.ReactNode
    hint?: React.ReactNode
    tone?: Tone
    delta?: React.ReactNode
  }[]
  footer?: React.ReactNode
}) {
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border/60 px-4 pt-3.5 pb-2.5 sm:px-5 sm:pt-4 sm:pb-3">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {description && (
          <p className="mt-1 hidden text-xs leading-relaxed text-muted-foreground sm:block">
            {description}
          </p>
        )}
      </div>
      {/*
        用 gap-px + 底色描边让网格自动生成 1px 分隔线，
        无需按索引计算边框，2 列（手机）与 4 列（桌面）都成立。
        断点放在 md：768px 起内容区就够放 4 列，
        1024–1280px 的常见窗口不再退化成 2 列。
      */}
      <div className="grid grid-cols-2 gap-px bg-border/60 md:grid-cols-4">
        {items.map((it, i) => (
          <div key={i} className="bg-card px-3.5 py-3 sm:px-5 sm:py-3.5">
            <p className="truncate text-xs text-muted-foreground">{it.label}</p>
            <p
              className={cn(
                // 手机上缩到 text-lg，避免六位数金额在窄列里折行
                'mt-0.5 text-lg font-semibold tracking-tight tabular-nums sm:mt-1 sm:text-2xl',
                amountToneClass(it.tone),
              )}
            >
              {it.value}
            </p>
            {it.delta && <div className="mt-1">{it.delta}</div>}
            {it.hint && (
              <p className="mt-1 text-[11px] leading-snug text-muted-foreground sm:text-xs sm:leading-relaxed">
                {it.hint}
              </p>
            )}
          </div>
        ))}
      </div>
      {footer && (
        <div className="border-t border-border/60 bg-secondary/20 px-4 py-2.5 sm:px-5 sm:py-3">
          {footer}
        </div>
      )}
    </Card>
  )
}
