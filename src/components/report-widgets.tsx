'use client'

import type { LucideIcon } from 'lucide-react'

import { ICON_TONE, type Tone } from '@/components/workbench'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { localDateOffset, localDateStr, localLastDayOfPrevMonth } from '@/lib/local-date'

export type StoreOption = { id: string; name: string }

export type ReportFiltersProps = {
  stores: StoreOption[]
  storeId: string
  from: string
  to: string
  loading?: boolean
  onStoreChange: (v: string) => void
  onFromChange: (v: string) => void
  onToChange: (v: string) => void
  onQuery: () => void
  /** 快捷区间：今天 / 近 7 天 / 本月 / 近 30 天 / 上月 */
  presets?: boolean
  extra?: React.ReactNode
}

function shiftDays(days: number): string {
  return localDateOffset(days)
}

function firstDayOfMonth(offset = 0): string {
  const d = new Date()
  d.setMonth(d.getMonth() + offset, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

function lastDayOfPrevMonth(): string {
  return localLastDayOfPrevMonth()
}

export function ReportFilters({
  stores,
  storeId,
  from,
  to,
  loading,
  onStoreChange,
  onFromChange,
  onToChange,
  onQuery,
  presets = true,
  extra,
}: ReportFiltersProps) {
  const today = localDateStr()

  return (
    <Card>
      <CardHeader>
        <CardTitle>查询范围</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">门店</Label>
            <select
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={storeId}
              onChange={(e) => onStoreChange(e.target.value)}
            >
              <option value="">全部门店</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">开始日期</Label>
            <Input type="date" value={from} onChange={(e) => onFromChange(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">结束日期</Label>
            <Input type="date" value={to} onChange={(e) => onToChange(e.target.value)} />
          </div>
          <div className="flex items-end gap-2">
            <Button type="button" onClick={onQuery} disabled={loading}>
              {loading ? '查询中…' : '查询'}
            </Button>
            {extra}
          </div>
        </div>

        {presets && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onFromChange(today)
                onToChange(today)
              }}
            >
              今天
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onFromChange(shiftDays(-6))
                onToChange(today)
              }}
            >
              近 7 天
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onFromChange(firstDayOfMonth())
                onToChange(today)
              }}
            >
              本月
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onFromChange(shiftDays(-29))
                onToChange(today)
              }}
            >
              近 30 天
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onFromChange(firstDayOfMonth(-1))
                onToChange(lastDayOfPrevMonth())
              }}
            >
              上月
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * 指标卡片。涨跌用国内财务惯例：增长红色、下降绿色。
 *
 * icon / iconTone 是可选的：7 个报表页都在用这个组件，
 * 不传图标时保持原有外观，避免为了看板的美化改动其他页面。
 */
export function MetricCard({
  label,
  value,
  hint,
  growth,
  tone,
  icon: Icon,
  iconTone = 'default',
}: {
  label: string
  value: string
  hint?: string
  growth?: string | null
  tone?: 'income' | 'expense' | 'default'
  icon?: LucideIcon
  iconTone?: Tone
}) {
  const toneClass =
    tone === 'income' ? 'text-red-600' : tone === 'expense' ? 'text-green-600' : ''
  const growthNum = growth === null || growth === undefined ? null : Number(growth)

  return (
    <Card className="h-full">
      <CardContent className="flex h-full items-start gap-3 pt-5">
        {Icon && (
          <span className={`icon-tile h-11 w-11 ${ICON_TONE[iconTone]}`}>
            <Icon className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className={`mt-1 text-xl font-semibold tabular-nums ${toneClass}`}>{value}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            {growthNum !== null && !Number.isNaN(growthNum) && (
              <span className={growthNum >= 0 ? 'text-red-600' : 'text-green-600'}>
                {growthNum >= 0 ? '▲' : '▼'} {Math.abs(growthNum).toFixed(2)}%
              </span>
            )}
            {hint && <span className="text-muted-foreground">{hint}</span>}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

/** 统一的错误提示。 */
export function ReportError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {message}
    </div>
  )
}

/** 环比增长率展示。 */
export function GrowthText({ value }: { value: string | null | undefined }) {
  if (value === null || value === undefined) {
    return <span className="text-muted-foreground">—</span>
  }
  const n = Number(value)
  if (Number.isNaN(n)) return <span className="text-muted-foreground">—</span>
  return (
    <span className={n >= 0 ? 'text-red-600' : 'text-green-600'}>
      {n >= 0 ? '+' : ''}
      {value}%
    </span>
  )
}

/** CSV 导出链接（浏览器直接下载，不走前端路由）。 */
export function ExportLink({ href, label = '导出 CSV' }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      className="inline-flex h-9 items-center rounded-md border border-input bg-background px-3 text-sm hover:bg-secondary"
    >
      {label}
    </a>
  )
}
