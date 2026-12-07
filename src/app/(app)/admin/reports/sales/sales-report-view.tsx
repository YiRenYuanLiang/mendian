'use client'

import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { CHART_COLORS, EChart } from '@/components/echart'
import {
  ExportLink,
  GrowthText,
  MetricCard,
  ReportError,
  ReportFilters,
  type StoreOption,
} from '@/components/report-widgets'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { localDateOffset, localDateStr } from '@/lib/local-date'

type Agg = {
  orderCount: number
  salesAmount: string
  costAmount: string
  grossProfit: string
  refundAmount: string
  itemCount: number
  grossMargin: string
  avgOrderAmount: string
}

type SalesReport = {
  period: { from: string; to: string }
  total: SalesTotals
  previous: Agg
  growth: { salesAmount: string | null; grossProfit: string | null; orderCount: string | null }
  trend: {
    date: string
    orderCount: number
    salesAmount: string
    costAmount: string
    grossProfit: string
    refundAmount: string
  }[]
  byStore: (Agg & {
    storeId: string
    storeName: string
    expenseAmount: string
    operatingProfit: string
  })[]
  byCategory: {
    categoryId: string
    name: string
    quantity: number
    amount: string
    grossProfit: string
    grossMargin: string
    share: string
  }[]
  byProduct: {
    productId: string
    name: string
    sku: string
    categoryName: string
    quantity: number
    amount: string
    costAmount: string
    grossProfit: string
    grossMargin: string
  }[]
  byMethod: { method: string; methodName: string; amount: string }[]
  bySalesperson: (Agg & {
    employeeId: string
    name: string
    commissionAmount: string
  })[]
  byBusinessType: {
    businessType: string
    quantity: number
    amount: string
    costAmount: string
    grossProfit: string
  }[]
  byExpenseCategory: {
    categoryId: string
    name: string
    amount: string
    count: number
    share: string
  }[]
}

/** 销售报表合计扩展字段（实收/未收/优惠/提成/费用/经营利润）。 */
type SalesTotals = Agg & {
  paidAmount: string
  unpaidAmount: string
  discountAmount: string
  commissionAmount: string
  expenseAmount: string
  operatingProfit: string
}

const BUSINESS_TYPE_NAMES: Record<string, string> = {
  NEW_PHONE: '新机',
  USED_PHONE: '二手机',
  ACCESSORY: '配件',
  REPAIR: '维修',
  CARRIER: '运营商业务',
}

function defaultFrom(): string {
  return localDateOffset(-29)
}

export function SalesReportView({ stores }: { stores: StoreOption[] }) {
  const [data, setData] = useState<SalesReport | null>(null)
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
        const res = await fetch(`/api/admin/reports/sales?${query}`)
        const json = await res.json()
        if (!res.ok) {
          setError(json.error ?? '查询失败')
          return
        }
        setData(json as SalesReport)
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
      legend: { data: ['净销售额', '毛利', '退款'], top: 0 },
      grid: { left: 56, right: 16, top: 32, bottom: 44 },
      xAxis: {
        type: 'category' as const,
        data: data.trend.map((t) => t.date.slice(5)),
        axisLabel: { rotate: 45, fontSize: 10 },
      },
      yAxis: { type: 'value' as const },
      series: [
        {
          name: '净销售额',
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.primary },
          data: data.trend.map((t) => Number(t.salesAmount)),
        },
        {
          name: '毛利',
          type: 'line' as const,
          smooth: true,
          itemStyle: { color: CHART_COLORS.income },
          data: data.trend.map((t) => Number(t.grossProfit)),
        },
        {
          name: '退款',
          type: 'line' as const,
          smooth: true,
          itemStyle: { color: CHART_COLORS.expense },
          data: data.trend.map((t) => Number(t.refundAmount)),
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

  const methodOption = useMemo(() => {
    if (!data || data.byMethod.length === 0) return null
    return {
      tooltip: { trigger: 'axis' as const },
      grid: { left: 72, right: 16, top: 16, bottom: 32 },
      xAxis: { type: 'value' as const },
      yAxis: {
        type: 'category' as const,
        data: data.byMethod.map((m) => m.methodName),
      },
      series: [
        {
          type: 'bar' as const,
          itemStyle: { color: CHART_COLORS.primary },
          data: data.byMethod.map((m) => Number(m.amount)),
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
        extra={<ExportLink href={`/api/admin/reports/export?type=sales&${query}`} />}
      />

      <ReportError message={error} />
      {loading && !data && <LoadingState />}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <MetricCard
              label="净销售额"
              value={`¥${data.total.salesAmount}`}
              growth={data.growth.salesAmount}
              hint="较上一等长区间"
            />
            <MetricCard
              label="毛利"
              value={`¥${data.total.grossProfit}`}
              growth={data.growth.grossProfit}
              hint={`毛利率 ${data.total.grossMargin}%`}
            />
            <MetricCard
              label="订单数"
              value={String(data.total.orderCount)}
              growth={data.growth.orderCount}
              hint={`净数量 ${data.total.itemCount} 件`}
            />
            <MetricCard label="客单价" value={`¥${data.total.avgOrderAmount}`} />
            <MetricCard
              label="累计退款"
              value={`¥${data.total.refundAmount}`}
              tone="expense"
            />
            <MetricCard label="实际收款" value={`¥${data.total.paidAmount}`} />
            <MetricCard
              label="未收款"
              value={`¥${data.total.unpaidAmount}`}
              tone="expense"
              hint="差额已生成应收单"
            />
            <MetricCard
              label="优惠金额"
              value={`¥${data.total.discountAmount}`}
              tone="expense"
              hint="不含旧机抵扣"
            />
            <MetricCard
              label="员工提成"
              value={`¥${data.total.commissionAmount}`}
              tone="expense"
              hint="待发，发放时计入工资费用"
            />
            <MetricCard label="经营费用" value={`¥${data.total.expenseAmount}`} tone="expense" hint="房租/工资等支出" />
            <MetricCard
              label="经营利润"
              value={`¥${data.total.operatingProfit}`}
              hint="毛利 − 费用（同利润分析口径）"
            />
          </div>

          {trendOption && (
            <Card>
              <CardHeader>
                <CardTitle>销售趋势</CardTitle>
              </CardHeader>
              <CardContent>
                <EChart option={trendOption} height={320} ariaLabel="销售额、毛利与退款趋势图" />
              </CardContent>
            </Card>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            {categoryOption && (
              <Card>
                <CardHeader>
                  <CardTitle>品类销售占比</CardTitle>
                </CardHeader>
                <CardContent>
                  <EChart option={categoryOption} height={260} ariaLabel="品类销售额占比图" />
                </CardContent>
              </Card>
            )}
            {methodOption && (
              <Card>
                <CardHeader>
                  <CardTitle>支付方式净额</CardTitle>
                </CardHeader>
                <CardContent>
                  <EChart option={methodOption} height={260} ariaLabel="支付方式净额柱状图" />
                </CardContent>
              </Card>
            )}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>分门店</CardTitle>
            </CardHeader>
            <CardContent>
              {data.byStore.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内没有销售单。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">门店</th>
                        <th className="py-2 pr-3 text-right">订单数</th>
                        <th className="py-2 pr-3 text-right">净销售额</th>
                        <th className="py-2 pr-3 text-right">成本</th>
                        <th className="py-2 pr-3 text-right">毛利</th>
                        <th className="py-2 pr-3 text-right">毛利率</th>
                        <th className="py-2 pr-3 text-right">费用</th>
                        <th className="py-2 pr-3 text-right">经营利润</th>
                        <th className="py-2 text-right">客单价</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byStore.map((s) => (
                        <tr key={s.storeId} className="border-b">
                          <td className="py-2 pr-3">{s.storeName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{s.orderCount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.salesAmount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.costAmount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.grossProfit}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{s.grossMargin}%</td>
                          <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground">
                            ¥{s.expenseAmount}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums font-medium">
                            ¥{s.operatingProfit}
                          </td>
                          <td className="py-2 text-right tabular-nums">¥{s.avgOrderAmount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>品类明细</CardTitle>
            </CardHeader>
            <CardContent>
              {data.byCategory.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内没有销售明细。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">品类</th>
                        <th className="py-2 pr-3 text-right">净数量</th>
                        <th className="py-2 pr-3 text-right">净销售额</th>
                        <th className="py-2 pr-3 text-right">毛利</th>
                        <th className="py-2 pr-3 text-right">毛利率</th>
                        <th className="py-2 text-right">占比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byCategory.map((c) => (
                        <tr key={c.categoryId} className="border-b">
                          <td className="py-2 pr-3">{c.name}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{c.quantity}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{c.amount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{c.grossProfit}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{c.grossMargin}%</td>
                          <td className="py-2 text-right tabular-nums">{c.share}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>商品排行（Top 50）</CardTitle>
            </CardHeader>
            <CardContent>
              {data.byProduct.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内没有销售明细。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">商品</th>
                        <th className="py-2 pr-3">SKU</th>
                        <th className="py-2 pr-3">品类</th>
                        <th className="py-2 pr-3 text-right">净数量</th>
                        <th className="py-2 pr-3 text-right">净销售额</th>
                        <th className="py-2 pr-3 text-right">毛利</th>
                        <th className="py-2 text-right">毛利率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byProduct.map((p) => (
                        <tr key={p.productId} className="border-b">
                          <td className="py-2 pr-3">{p.name}</td>
                          <td className="py-2 pr-3 text-xs text-muted-foreground">{p.sku}</td>
                          <td className="py-2 pr-3 text-muted-foreground">{p.categoryName}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{p.quantity}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{p.amount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{p.grossProfit}</td>
                          <td className="py-2 text-right tabular-nums">{p.grossMargin}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>销售员业绩</CardTitle>
            </CardHeader>
            <CardContent>
              {data.bySalesperson.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内没有带销售员的订单。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">销售员</th>
                        <th className="py-2 pr-3 text-right">订单数</th>
                        <th className="py-2 pr-3 text-right">净销售额</th>
                        <th className="py-2 pr-3 text-right">毛利</th>
                        <th className="py-2 pr-3 text-right">毛利率</th>
                        <th className="py-2 pr-3 text-right">提成</th>
                        <th className="py-2 text-right">客单价</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.bySalesperson.map((s) => (
                        <tr key={s.employeeId} className="border-b">
                          <td className="py-2 pr-3">{s.name}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{s.orderCount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.salesAmount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{s.grossProfit}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{s.grossMargin}%</td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            ¥{s.commissionAmount ?? '0.00'}
                          </td>
                          <td className="py-2 text-right tabular-nums">¥{s.avgOrderAmount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>业务类型</CardTitle>
            </CardHeader>
            <CardContent>
              {!data.byBusinessType || data.byBusinessType.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内没有销售明细。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">业务类型</th>
                        <th className="py-2 pr-3 text-right">净数量</th>
                        <th className="py-2 pr-3 text-right">净销售额</th>
                        <th className="py-2 pr-3 text-right">成本</th>
                        <th className="py-2 text-right">毛利</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byBusinessType.map((b) => (
                        <tr key={b.businessType} className="border-b">
                          <td className="py-2 pr-3">
                            {BUSINESS_TYPE_NAMES[b.businessType] ?? b.businessType}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{b.quantity}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{b.amount}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">¥{b.costAmount}</td>
                          <td className="py-2 text-right tabular-nums">¥{b.grossProfit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>经营费用构成</CardTitle>
            </CardHeader>
            <CardContent>
              {!data.byExpenseCategory || data.byExpenseCategory.length === 0 ? (
                <p className="text-sm text-muted-foreground">区间内没有登记费用支出。</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3">费用分类</th>
                        <th className="py-2 pr-3 text-right">笔数</th>
                        <th className="py-2 pr-3 text-right">金额</th>
                        <th className="py-2 text-right">占费用比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byExpenseCategory.map((c) => (
                        <tr key={c.categoryId} className="border-b">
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

          <Card>
            <CardHeader>
              <CardTitle>环比（上一等长区间）</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <p className="text-muted-foreground">净销售额</p>
                <p className="tabular-nums">
                  ¥{data.previous.salesAmount} → ¥{data.total.salesAmount}（
                  <GrowthText value={data.growth.salesAmount} />）
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">毛利</p>
                <p className="tabular-nums">
                  ¥{data.previous.grossProfit} → ¥{data.total.grossProfit}（
                  <GrowthText value={data.growth.grossProfit} />）
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">订单数</p>
                <p className="tabular-nums">
                  {data.previous.orderCount} → {data.total.orderCount}（
                  <GrowthText value={data.growth.orderCount} />）
                </p>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
