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

type InventoryReport = {
  period: { from: string; to: string }
  total: { skuCount: number; quantity: number; cost: string }
  turnover: { soldCost: string; inventoryCost: string; rate: string; note: string }
  byStore: { storeId: string; storeName: string; quantity: number; cost: string; share: string }[]
  byCategory: {
    categoryId: string
    name: string
    quantity: number
    cost: string
    share: string
  }[]
  ageBuckets: { key: string; label: string; quantity: number; cost: string; share: string }[]
  serialAge: { key: string; label: string; count: number }[]
  serialInStock: number
  slowMoving: {
    storeName: string
    productName: string
    sku: string
    quantity: number
    cost: string
    ageDays: number | null
    lastInDate: string | null
  }[]
  slowMovingCount: number
  slowMovingCost: string
}

function defaultFrom(): string {
  return localDateOffset(-89)
}

export function InventoryReportView({ stores }: { stores: StoreOption[] }) {
  const [data, setData] = useState<InventoryReport | null>(null)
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
        const res = await fetch(`/api/admin/reports/inventory?${query}`)
        const json = await res.json()
        if (!res.ok) {
          setError(json.error ?? '查询失败')
          return
        }
        setData(json as InventoryReport)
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

  const ageOption = useMemo(() => {
    if (!data) return null
    return {
      tooltip: { trigger: 'axis' as const },
      grid: { left: 56, right: 16, top: 24, bottom: 40 },
      xAxis: {
        type: 'category' as const,
        data: data.ageBuckets.map((b) => b.label),
        axisLabel: { fontSize: 11 },
      },
      yAxis: { type: 'value' as const },
      series: [
        {
          name: '库存金额',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.primary },
          data: data.ageBuckets.map((b) => Number(b.cost)),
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
          data: data.byCategory.map((c) => ({ name: c.name, value: Number(c.cost) })),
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
        extra={<ExportLink href={`/api/admin/reports/export?type=inventory&${query}`} />}
      />

      <ReportError message={error} />
      {loading && !data && <LoadingState />}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="库存金额"
              value={`¥${data.total.cost}`}
              hint={`${data.total.skuCount} 个 SKU`}
            />
            <MetricCard label="在库数量" value={`${data.total.quantity} 件`} />
            <MetricCard
              label="周转率"
              value={`${data.turnover.rate} 次`}
              hint={`期间销售成本 ¥${data.turnover.soldCost}`}
            />
            <MetricCard
              label="滞销库存"
              value={`¥${data.slowMovingCost}`}
              hint={`${data.slowMovingCount} 个 SKU 区间内无销售`}
              tone="expense"
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {ageOption && (
              <Card>
                <CardHeader>
                  <CardTitle>库龄分布（按库存金额）</CardTitle>
                </CardHeader>
                <CardContent>
                  <EChart option={ageOption} height={280} ariaLabel="库存库龄分布柱状图" />
                </CardContent>
              </Card>
            )}
            {categoryOption && (
              <Card>
                <CardHeader>
                  <CardTitle>品类库存占比</CardTitle>
                </CardHeader>
                <CardContent>
                  <EChart option={categoryOption} height={280} ariaLabel="品类库存金额占比图" />
                </CardContent>
              </Card>
            )}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>分门店库存</CardTitle>
              </CardHeader>
              <CardContent>
                {data.byStore.length === 0 ? (
                  <p className="text-sm text-muted-foreground">没有在库商品。</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">门店</th>
                        <th className="py-2 pr-3 text-right">数量</th>
                        <th className="py-2 pr-3 text-right">金额</th>
                        <th className="py-2 text-right">占比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byStore.map((s) => (
                        <tr key={s.storeId} className="border-b">
                          <td className="py-2 pr-3">{s.storeName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{s.quantity}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.cost}</td>
                          <td className="py-2 text-right tabular-nums">{s.share}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>在库设备库龄（{data.serialInStock} 台）</CardTitle>
              </CardHeader>
              <CardContent>
                {data.serialInStock === 0 ? (
                  <p className="text-sm text-muted-foreground">没有在库的单台设备。</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">库龄</th>
                        <th className="py-2 text-right">台数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.serialAge.map((b) => (
                        <tr key={b.key} className="border-b">
                          <td className="py-2 pr-3">{b.label}</td>
                          <td className="py-2 text-right tabular-nums">{b.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>滞销清单（区间内无销售）</CardTitle>
            </CardHeader>
            <CardContent>
              {data.slowMoving.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内所有在库商品均有销售。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">门店</th>
                        <th className="py-2 pr-3">商品</th>
                        <th className="py-2 pr-3">SKU</th>
                        <th className="py-2 pr-3 text-right">在库</th>
                        <th className="py-2 pr-3 text-right">库存金额</th>
                        <th className="py-2 pr-3 text-right">库龄（天）</th>
                        <th className="py-2 text-right">最近入库</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.slowMoving.map((s) => (
                        <tr key={`${s.storeName}-${s.sku}`} className="border-b">
                          <td className="py-2 pr-3">{s.storeName}</td>
                          <td className="py-2 pr-3">{s.productName}</td>
                          <td className="py-2 pr-3 text-xs text-muted-foreground">{s.sku}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{s.quantity}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.cost}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            {s.ageDays ?? '—'}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {s.lastInDate ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-3 text-xs text-muted-foreground">{data.turnover.note}</p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
