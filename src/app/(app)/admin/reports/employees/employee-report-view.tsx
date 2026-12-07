'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { CHART_COLORS, EChart } from '@/components/echart'
import {
  ExportLink,
  MetricCard,
  ReportError,
  ReportFilters,
  type StoreOption,
} from '@/components/report-widgets'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { localDateOffset, localDateStr } from '@/lib/local-date'

type EmployeeReport = {
  period: { from: string; to: string }
  total: {
    orderCount: number
    salesAmount: string
    grossProfit: string
    grossMargin: string
  }
  rows: {
    employeeId: string
    name: string
    storeName: string
    orderCount: number
    salesAmount: string
    grossProfit: string
    grossMargin: string
    avgOrderAmount: string
    commissionPending: string
    commissionSettled: string
    commissionTotal: string
    salesShare: string
  }[]
  unassigned: { orderCount: number; salesAmount: string }
}

function defaultFrom(): string {
  return localDateOffset(-29)
}

export function EmployeeReportView({ stores }: { stores: StoreOption[] }) {
  const [data, setData] = useState<EmployeeReport | null>(null)
  const [storeId, setStoreId] = useState('')
  const [from, setFrom] = useState(defaultFrom())
  const [to, setTo] = useState(localDateStr())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const query = useMemo(() => {
    const p = new URLSearchParams()
    if (storeId) p.set('storeId', storeId)
    if (from) p.set('from', from)
    if (to) p.set('to', to)
    return p.toString()
  }, [storeId, from, to])

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        const res = await fetch(`/api/admin/reports/employees?${query}`)
        const json = await res.json()
        if (!res.ok) {
          setError(json.error ?? '查询失败')
          return
        }
        setData(json as EmployeeReport)
      } catch {
        setError('网络错误，报表未加载')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [query],
  )

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(true)
    }, 0)
    return () => clearTimeout(timer)
  }, [load])

  const rankOption = useMemo(() => {
    if (!data || data.rows.length === 0) return null
    const top = data.rows.slice(0, 10)
    return {
      tooltip: { trigger: 'axis' as const },
      legend: { data: ['净销售额', '毛利'], top: 0 },
      grid: { left: 72, right: 16, top: 32, bottom: 32 },
      xAxis: { type: 'value' as const },
      yAxis: {
        type: 'category' as const,
        data: top.map((r) => r.name).reverse(),
      },
      series: [
        {
          name: '净销售额',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.primary },
          data: top.map((r) => Number(r.salesAmount)).reverse(),
        },
        {
          name: '毛利',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.income },
          data: top.map((r) => Number(r.grossProfit)).reverse(),
        },
      ],
    }
  }, [data])

  return (
    <div className="space-y-6">
      <ReportFilters
        stores={stores}
        storeId={storeId}
        from={from}
        to={to}
        loading={loading}
        onStoreChange={setStoreId}
        onFromChange={setFrom}
        onToChange={setTo}
        onQuery={() => void load()}
        extra={<ExportLink href={`/api/admin/reports/export?type=employees&${query}`} />}
      />

      <ReportError message={error} />
      {loading && !data && <LoadingState />}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="区间净销售额"
              value={`¥${data.total.salesAmount}`}
              hint={`${data.total.orderCount} 单`}
            />
            <MetricCard
              label="区间毛利"
              value={`¥${data.total.grossProfit}`}
              hint={`毛利率 ${data.total.grossMargin}%`}
            />
            <MetricCard label="参评销售员" value={`${data.rows.length} 人`} />
            <MetricCard
              label="未指定销售员"
              value={`¥${data.unassigned.salesAmount}`}
              hint={`${data.unassigned.orderCount} 单`}
              tone="expense"
            />
          </div>

          {rankOption && (
            <Card>
              <CardHeader>
                <CardTitle>业绩排行（Top 10）</CardTitle>
              </CardHeader>
              <CardContent>
                <EChart option={rankOption} height={320} ariaLabel="销售员业绩排行柱状图" />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>业绩明细</CardTitle>
            </CardHeader>
            <CardContent>
              {data.rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内没有带销售员的订单。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">销售员</th>
                        <th className="py-2 pr-3">门店</th>
                        <th className="py-2 pr-3 text-right">订单数</th>
                        <th className="py-2 pr-3 text-right">净销售额</th>
                        <th className="py-2 pr-3 text-right">占比</th>
                        <th className="py-2 pr-3 text-right">毛利</th>
                        <th className="py-2 pr-3 text-right">客单价</th>
                        <th className="py-2 pr-3 text-right">待发提成</th>
                        <th className="py-2 text-right">已发提成</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((r) => (
                        <tr key={r.employeeId} className="border-b">
                          <td className="py-2 pr-3 font-medium">{r.name}</td>
                          <td className="py-2 pr-3 text-muted-foreground">{r.storeName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{r.orderCount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{r.salesAmount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{r.salesShare}%</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{r.grossProfit}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            ¥{r.avgOrderAmount}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            ¥{r.commissionPending}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            ¥{r.commissionSettled}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
