'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { CHART_COLORS, EChart } from '@/components/echart'
import {
  MetricCard,
  ReportError,
  ReportFilters,
  type StoreOption,
} from '@/components/report-widgets'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { localDateOffset, localDateStr } from '@/lib/local-date'

type StoreCompare = {
  period: { from: string; to: string }
  total: {
    orderCount: number
    salesAmount: string
    grossProfit: string
    expense: string
    netProfit: string
  }
  rows: {
    storeId: string
    storeName: string
    orderCount: number
    salesAmount: string
    costAmount: string
    grossProfit: string
    grossMargin: string
    avgOrderAmount: string
    expense: string
    netProfit: string
    netMargin: string
    inventoryQuantity: number
    inventoryCost: string
    receivableOutstanding: string
    payableOutstanding: string
    commissionPending: string
    employeeCount: number
    salesPerEmployee: string
  }[]
}

function defaultFrom(): string {
  return localDateOffset(-29)
}

export function StoreCompareView({ stores }: { stores: StoreOption[] }) {
  const [data, setData] = useState<StoreCompare | null>(null)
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
        const res = await fetch(`/api/admin/reports/stores?${query}`)
        const json = await res.json()
        if (!res.ok) {
          setError(json.error ?? '查询失败')
          return
        }
        setData(json as StoreCompare)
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

  const compareOption = useMemo(() => {
    if (!data || data.rows.length === 0) return null
    return {
      tooltip: { trigger: 'axis' as const },
      legend: { data: ['净销售额', '毛利', '费用', '经营净利'], top: 0 },
      grid: { left: 56, right: 16, top: 32, bottom: 32 },
      xAxis: {
        type: 'category' as const,
        data: data.rows.map((r) => r.storeName),
      },
      yAxis: { type: 'value' as const },
      series: [
        {
          name: '净销售额',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.primary },
          data: data.rows.map((r) => Number(r.salesAmount)),
        },
        {
          name: '毛利',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.income },
          data: data.rows.map((r) => Number(r.grossProfit)),
        },
        {
          name: '费用',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.expense },
          data: data.rows.map((r) => Number(r.expense)),
        },
        {
          name: '经营净利',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.neutral },
          data: data.rows.map((r) => Number(r.netProfit)),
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
      />

      <ReportError message={error} />
      {loading && !data && <LoadingState />}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <MetricCard
              label="合计净销售额"
              value={`¥${data.total.salesAmount}`}
              hint={`${data.total.orderCount} 单`}
            />
            <MetricCard label="合计毛利" value={`¥${data.total.grossProfit}`} />
            <MetricCard label="合计费用" value={`¥${data.total.expense}`} tone="expense" />
            <MetricCard label="合计经营净利" value={`¥${data.total.netProfit}`} />
            <MetricCard label="门店数" value={`${data.rows.length} 家`} />
          </div>

          {compareOption && (
            <Card>
              <CardHeader>
                <CardTitle>门店对比</CardTitle>
              </CardHeader>
              <CardContent>
                <EChart option={compareOption} height={320} ariaLabel="门店销售毛利费用净利对比图" />
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>对比明细</CardTitle>
            </CardHeader>
            <CardContent>
              {data.rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">没有可对比的门店。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">门店</th>
                        <th className="py-2 pr-3 text-right">订单数</th>
                        <th className="py-2 pr-3 text-right">净销售额</th>
                        <th className="py-2 pr-3 text-right">毛利</th>
                        <th className="py-2 pr-3 text-right">毛利率</th>
                        <th className="py-2 pr-3 text-right">费用</th>
                        <th className="py-2 pr-3 text-right">经营净利</th>
                        <th className="py-2 pr-3 text-right">净利率</th>
                        <th className="py-2 pr-3 text-right">库存金额</th>
                        <th className="py-2 pr-3 text-right">未结应收</th>
                        <th className="py-2 pr-3 text-right">未结应付</th>
                        <th className="py-2 pr-3 text-right">待发提成</th>
                        <th className="py-2 pr-3 text-right">员工数</th>
                        <th className="py-2 text-right">人均销售额</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((r) => (
                        <tr key={r.storeId} className="border-b">
                          <td className="py-2 pr-3 font-medium">{r.storeName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{r.orderCount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{r.salesAmount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{r.grossProfit}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{r.grossMargin}%</td>
                          <td className="py-2 pr-3 text-right tabular-nums text-green-600">
                            ¥{r.expense}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums font-medium">
                            ¥{r.netProfit}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{r.netMargin}%</td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            ¥{r.inventoryCost}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            ¥{r.receivableOutstanding}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            ¥{r.payableOutstanding}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            ¥{r.commissionPending}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{r.employeeCount}</td>
                          <td className="py-2 text-right tabular-nums">
                            ¥{r.salesPerEmployee}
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
