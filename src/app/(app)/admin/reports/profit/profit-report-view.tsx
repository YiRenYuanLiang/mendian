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

type ProfitReport = {
  period: { from: string; to: string }
  sales: {
    orderCount: number
    salesAmount: string
    costAmount: string
    grossProfit: string
    grossMargin: string
  }
  expense: { total: string; count: number; rate: string }
  otherIncome: { total: string; count: number; name: string }
  netProfit: string
  netMargin: string
  trend: {
    date: string
    salesAmount: string
    grossProfit: string
    expense: string
    netProfit: string
  }[]
  byCategory: { key: string; name: string; amount: string; count: number; share: string }[]
  byStore: {
    storeId: string
    storeName: string
    salesAmount: string
    grossProfit: string
    grossMargin: string
    expense: string
    otherIncome: string
    netProfit: string
    netMargin: string
  }[]
}

function defaultFrom(): string {
  return localDateOffset(-29)
}

export function ProfitReportView({ stores }: { stores: StoreOption[] }) {
  const [data, setData] = useState<ProfitReport | null>(null)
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
        const res = await fetch(`/api/admin/reports/profit?${query}`)
        const json = await res.json()
        if (!res.ok) {
          setError(json.error ?? '查询失败')
          return
        }
        setData(json as ProfitReport)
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

  const trendOption = useMemo(() => {
    if (!data) return null
    return {
      tooltip: { trigger: 'axis' as const },
      legend: { data: ['毛利', '费用', '经营净利'], top: 0 },
      grid: { left: 56, right: 16, top: 32, bottom: 44 },
      xAxis: {
        type: 'category' as const,
        data: data.trend.map((t) => t.date.slice(5)),
        axisLabel: { rotate: 45, fontSize: 10 },
      },
      yAxis: { type: 'value' as const },
      series: [
        {
          name: '毛利',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.primary },
          data: data.trend.map((t) => Number(t.grossProfit)),
        },
        {
          name: '费用',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.expense },
          data: data.trend.map((t) => Number(t.expense)),
        },
        {
          name: '经营净利',
          type: 'line' as const,
          smooth: true,
          itemStyle: { color: CHART_COLORS.income },
          data: data.trend.map((t) => Number(t.netProfit)),
        },
      ],
    }
  }, [data])

  const categoryOption = useMemo(() => {
    if (!data || data.byCategory.length === 0) return null
    return {
      tooltip: { trigger: 'item' as const, formatter: '{b}：¥{c}（{d}%）' },
      legend: { bottom: 0, type: 'scroll' as const },
      color: CHART_COLORS.series,
      series: [
        {
          type: 'pie' as const,
          radius: ['45%', '70%'],
          center: ['50%', '45%'],
          label: { show: false },
          data: data.byCategory.map((c) => ({ name: c.name, value: Number(c.amount) })),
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
              label="净销售额"
              value={`¥${data.sales.salesAmount}`}
              hint={`${data.sales.orderCount} 单`}
            />
            <MetricCard
              label="毛利"
              value={`¥${data.sales.grossProfit}`}
              hint={`毛利率 ${data.sales.grossMargin}%`}
            />
            <MetricCard
              label="其他收入"
              value={`¥${data.otherIncome.total}`}
              hint={`${data.otherIncome.count} 笔`}
              tone="income"
            />
            <MetricCard
              label="费用"
              value={`¥${data.expense.total}`}
              hint={`${data.expense.count} 笔，费用率 ${data.expense.rate}%`}
              tone="expense"
            />
            <MetricCard
              label="经营净利"
              value={`¥${data.netProfit}`}
              hint={`净利率 ${data.netMargin}%`}
            />
          </div>

          {trendOption && (
            <Card>
              <CardHeader>
                <CardTitle>毛利 / 费用 / 净利趋势</CardTitle>
              </CardHeader>
              <CardContent>
                <EChart option={trendOption} height={320} ariaLabel="毛利费用与净利趋势图" />
              </CardContent>
            </Card>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            {categoryOption && (
              <Card>
                <CardHeader>
                  <CardTitle>费用分类构成</CardTitle>
                </CardHeader>
                <CardContent>
                  <EChart option={categoryOption} height={260} ariaLabel="费用分类占比图" />
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>费用分类明细</CardTitle>
              </CardHeader>
              <CardContent>
                {data.byCategory.length === 0 ? (
                  <p className="text-sm text-muted-foreground">区间内没有登记费用。</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-muted-foreground">
                          <th className="py-2 pr-3">分类</th>
                          <th className="py-2 pr-3 text-right">笔数</th>
                          <th className="py-2 pr-3 text-right">金额</th>
                          <th className="py-2 text-right">占比</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.byCategory.map((c) => (
                          <tr key={c.key} className="border-b">
                            <td className="py-2 pr-3">{c.name}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">{c.count}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">¥{c.amount}</td>
                            <td className="py-2 text-right tabular-nums">{c.share}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>分门店利润</CardTitle>
            </CardHeader>
            <CardContent>
              {data.byStore.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内没有数据。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">门店</th>
                        <th className="py-2 pr-3 text-right">净销售额</th>
                        <th className="py-2 pr-3 text-right">毛利</th>
                        <th className="py-2 pr-3 text-right">毛利率</th>
                        <th className="py-2 pr-3 text-right">其他收入</th>
                        <th className="py-2 pr-3 text-right">费用</th>
                        <th className="py-2 pr-3 text-right">经营净利</th>
                        <th className="py-2 text-right">净利率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byStore.map((s) => (
                        <tr key={s.storeId} className="border-b">
                          <td className="py-2 pr-3">{s.storeName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.salesAmount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.grossProfit}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{s.grossMargin}%</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.otherIncome}</td>
                          <td className="py-2 pr-3 text-right tabular-nums text-green-600">
                            ¥{s.expense}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums font-medium">
                            ¥{s.netProfit}
                          </td>
                          <td className="py-2 text-right tabular-nums">{s.netMargin}%</td>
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
