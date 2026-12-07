'use client'

import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronRight,
  Coins,
  Package,
  Receipt,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import Link from 'next/link'
import { LoadingState } from '@/components/ui/skeleton'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { CHART_COLORS, EChart } from '@/components/echart'
import { MetricCard, ReportError, type StoreOption } from '@/components/report-widgets'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select } from '@/components/ui/select'

type Dashboard = {
  date: string
  today: {
    orderCount: number
    salesAmount: string
    grossProfit: string
    grossMargin: string
    avgOrderAmount: string
    growthVsYesterday: { salesAmount: string | null; orderCount: string | null }
  }
  month: {
    orderCount: number
    salesAmount: string
    grossProfit: string
    grossMargin: string
    expense: string
    netProfit: string
    netMargin: string
    expenseRate: string
    growthVsLastMonth: { salesAmount: string | null; grossProfit: string | null }
  }
  trend: { date: string; orderCount: number; salesAmount: string; grossProfit: string }[]
  finance: {
    accountBalance: string
    accountCount: number
    receivableOutstanding: string
    receivableCount: number
    overdueReceivables: number
    payableOutstanding: string
    payableCount: number
    overduePayables: number
    pendingCommission: string
    pendingCommissionCount: number
  }
  inventory: {
    totalCost: string
    totalQuantity: number
    skuCount: number
    byCategory: { name: string; quantity: number; cost: string; share: string }[]
    lowStock: { storeName: string; productName: string; sku: string; quantity: number }[]
  }
}

/** 环形指标：半环 + 中心百分比，对应设计稿右上角的容量环。 */
function GaugeRing({ percent, label, hint }: { percent: number; label: string; hint: string }) {
  const clamped = Math.max(0, Math.min(100, percent))
  const r = 58
  // 半环：只画上半圈，起止角 180° → 0°
  const circumference = Math.PI * r
  const dash = (clamped / 100) * circumference

  return (
    <div className="flex flex-col items-center">
      <div className="relative h-[84px] w-[150px]">
        <svg viewBox="0 0 150 84" className="h-full w-full" aria-hidden>
          <defs>
            <linearGradient id="gauge-grad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#7cc4ff" />
              <stop offset="100%" stopColor="#3b9eff" />
            </linearGradient>
          </defs>
          {/* 轨道 */}
          <path
            d={`M ${75 - r} 75 A ${r} ${r} 0 0 1 ${75 + r} 75`}
            fill="none"
            stroke="var(--secondary)"
            strokeWidth={16}
            strokeLinecap="round"
          />
          {/* 进度 */}
          <path
            d={`M ${75 - r} 75 A ${r} ${r} 0 0 1 ${75 + r} 75`}
            fill="none"
            stroke="url(#gauge-grad)"
            strokeWidth={16}
            strokeLinecap="round"
            strokeDasharray={`${dash} ${circumference}`}
          />
        </svg>
        <div className="absolute inset-x-0 bottom-0 text-center">
          <p className="text-2xl font-bold tracking-tight tabular-nums">{clamped.toFixed(0)}%</p>
        </div>
      </div>
      <p className="mt-2 text-sm font-medium">{label}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </div>
  )
}

export function DashboardView({ stores }: { stores: StoreOption[] }) {
  const [data, setData] = useState<Dashboard | null>(null)
  const [storeId, setStoreId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        if (storeId) params.set('storeId', storeId)
        const res = await fetch(`/api/admin/reports/dashboard?${params.toString()}`)
        const json = await res.json()
        if (!res.ok) {
          setError(json.error ?? '加载失败')
          return
        }
        setData(json as Dashboard)
      } catch {
        setError('网络错误，看板未加载')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [storeId],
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
      tooltip: {
        trigger: 'axis' as const,
        valueFormatter: (v: number) => `¥${Number(v).toLocaleString('zh-CN')}`,
      },
      legend: { data: ['净销售额', '毛利'], bottom: 0, icon: 'roundRect' },
      grid: { left: 48, right: 12, top: 16, bottom: 44 },
      xAxis: {
        type: 'category' as const,
        data: data.trend.map((t) => t.date.slice(5)),
        axisLabel: { fontSize: 10 },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value' as const,
        axisLabel: { formatter: (v: number) => (v >= 1000 ? `${v / 1000}k` : String(v)) },
      },
      series: [
        {
          name: '净销售额',
          type: 'bar' as const,
          barMaxWidth: 14,
          // 圆角柱：设计稿的柱子是圆头，不是直角
          itemStyle: { color: CHART_COLORS.primary, borderRadius: [7, 7, 0, 0] },
          data: data.trend.map((t) => Number(t.salesAmount)),
        },
        {
          name: '毛利',
          type: 'bar' as const,
          barMaxWidth: 14,
          itemStyle: { color: CHART_COLORS.income, borderRadius: [7, 7, 0, 0] },
          data: data.trend.map((t) => Number(t.grossProfit)),
        },
      ],
    }
  }, [data])

  const inventoryOption = useMemo(() => {
    if (!data || data.inventory.byCategory.length === 0) return null
    return {
      tooltip: { trigger: 'item' as const, formatter: '{b}：¥{c}（{d}%）' },
      legend: { bottom: 0, type: 'scroll' as const, icon: 'circle' },
      color: CHART_COLORS.series,
      series: [
        {
          type: 'pie' as const,
          radius: ['52%', '76%'],
          center: ['50%', '44%'],
          avoidLabelOverlap: true,
          label: { show: false },
          itemStyle: { borderColor: '#ffffff', borderWidth: 3, borderRadius: 6 },
          data: data.inventory.byCategory.map((c) => ({
            name: c.name,
            value: Number(c.cost),
          })),
        },
      ],
    }
  }, [data])

  /** 右侧图标宫格：把最常去的四个页面做成大图标入口，对应设计稿的「File Drive」。 */
  const shortcuts = useMemo(
    () => [
      { label: '销售订单', href: '/admin/sales', icon: ShoppingBag, tone: 'bg-candy-blue-soft text-candy-blue' },
      { label: '库存', href: '/admin/inventory', icon: Boxes, tone: 'bg-candy-mint-soft text-candy-mint' },
      { label: '应收', href: '/admin/receivables', icon: Receipt, tone: 'bg-candy-pink-soft text-candy-pink' },
      { label: '提成', href: '/admin/commission-records', icon: Coins, tone: 'bg-candy-amber-soft text-candy-amber' },
    ],
    [],
  )

  return (
    <div className="space-y-6">
      {/* 顶部工具条：门店切换 + 刷新 */}
      <div className="flex flex-wrap items-center gap-3">
        <Select
          className="h-9 w-auto min-w-36 bg-card"
          value={storeId}
          onChange={(e) => setStoreId(e.target.value)}
          aria-label="选择门店"
        >
          <option value="">全部门店</option>
          {stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Button type="button" variant="outline" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" />
          刷新
        </Button>
      </div>

      <ReportError message={error} />
      {loading && !data && <LoadingState />}

      {data && (
        <>
          {/*
            三栏布局照设计稿：左侧指标列、中间图表、右侧环形指标与图标宫格。
            手机上按 今日 → 趋势 → 环形 → 宫格 → 明细 的顺序堆叠。
          */}
          <section className="grid gap-4 xl:grid-cols-12">
            {/* 左：今日概览 —— 主卡用实心蓝渐变，其余降为白底图标卡 */}
            <div className="grid gap-4 sm:grid-cols-2 xl:col-span-3 xl:grid-cols-1">
              <Card className="hero-card">
                <CardContent className="p-5">
                  <div className="flex items-center gap-2.5">
                    <span className="icon-tile h-9 w-9 bg-white/20">
                      <TrendingUp className="h-4 w-4" />
                    </span>
                    <p className="text-xs font-medium opacity-90">今日净销售额</p>
                  </div>
                  <p className="mt-3 text-3xl font-bold tracking-tight tabular-nums">
                    ¥{data.today.salesAmount}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    {data.today.growthVsYesterday.salesAmount !== null && (
                      <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-medium">
                        {Number(data.today.growthVsYesterday.salesAmount) >= 0 ? '▲' : '▼'}{' '}
                        {Math.abs(Number(data.today.growthVsYesterday.salesAmount)).toFixed(2)}% 较昨日
                      </span>
                    )}
                    <span className="opacity-85">数据日期 {data.date}</span>
                  </div>
                </CardContent>
              </Card>

              <MetricCard
                icon={Coins}
                iconTone="pink"
                label="今日毛利"
                value={`¥${data.today.grossProfit}`}
                hint={`毛利率 ${data.today.grossMargin}%`}
              />
              <MetricCard
                icon={ShoppingBag}
                iconTone="info"
                label="今日订单数"
                value={String(data.today.orderCount)}
                growth={data.today.growthVsYesterday.orderCount}
                hint="较昨日"
              />
              <MetricCard
                icon={Receipt}
                iconTone="amber"
                label="今日客单价"
                value={`¥${data.today.avgOrderAmount}`}
                hint="单均成交额"
              />
            </div>

            {/* 中：趋势图 + 本月累计 */}
            <div className="space-y-4 xl:col-span-6">
              <Card>
                <CardHeader className="flex-row items-center justify-between space-y-0">
                  <div>
                    <CardTitle>近 30 天销售趋势</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">净销售额与毛利</p>
                  </div>
                </CardHeader>
                <CardContent>
                  <EChart
                    option={trendOption ?? {}}
                    heightClassName="h-56 sm:h-64"
                    ariaLabel="近 30 天销售额与毛利趋势图"
                  />
                </CardContent>
              </Card>

              <div className="grid gap-4 sm:grid-cols-2">
                <MetricCard
                  icon={Coins}
                  iconTone="info"
                  label="本月净销售额"
                  value={`¥${data.month.salesAmount}`}
                  growth={data.month.growthVsLastMonth.salesAmount}
                  hint="较上月同期"
                />
                <MetricCard
                  icon={TrendingUp}
                  iconTone="pink"
                  label="本月毛利"
                  value={`¥${data.month.grossProfit}`}
                  growth={data.month.growthVsLastMonth.grossProfit}
                  hint={`毛利率 ${data.month.grossMargin}%`}
                />
                <MetricCard
                  icon={Wallet}
                  iconTone="mint"
                  label="本月费用"
                  value={`¥${data.month.expense}`}
                  hint={`费用率 ${data.month.expenseRate}%`}
                  tone="expense"
                />
                <MetricCard
                  icon={CheckCircle2}
                  iconTone={Number(data.month.netProfit) >= 0 ? 'pink' : 'mint'}
                  label="本月经营净利"
                  value={`¥${data.month.netProfit}`}
                  hint={`净利率 ${data.month.netMargin}%`}
                  tone={Number(data.month.netProfit) >= 0 ? 'income' : 'expense'}
                />
              </div>
            </div>

            {/* 右：环形指标 + 图标宫格 */}
            <div className="space-y-4 xl:col-span-3">
              <Card>
                <CardContent className="p-5">
                  <GaugeRing
                    percent={Number(data.month.grossMargin) || 0}
                    label="本月毛利率"
                    hint={`毛利 ¥${data.month.grossProfit}`}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                  <CardTitle className="text-base">快捷入口</CardTitle>
                  <Link
                    href="/admin/reports"
                    className="text-xs text-primary transition-opacity hover:opacity-80"
                  >
                    全部报表
                  </Link>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-3">
                  {shortcuts.map((s) => {
                    const Icon = s.icon
                    return (
                      <Link
                        key={s.href}
                        href={s.href}
                        className="ios-press flex flex-col items-center gap-2 rounded-2xl bg-muted/70 px-3 py-4 transition-colors hover:bg-secondary"
                      >
                        <span className={`icon-tile h-11 w-11 ${s.tone}`}>
                          <Icon className="h-5 w-5" />
                        </span>
                        <span className="text-xs font-medium">{s.label}</span>
                      </Link>
                    )
                  })}
                </CardContent>
              </Card>
            </div>
          </section>

          {/* 待办预警：有问题才警示，为 0 显示绿色对勾 */}
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle>待办预警</CardTitle>
              <span className="text-xs text-muted-foreground">点击进入对应页面处理</span>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  label: '逾期应收',
                  count: data.finance.overdueReceivables,
                  unit: '单',
                  href: '/admin/receivables',
                },
                {
                  label: '逾期应付',
                  count: data.finance.overduePayables,
                  unit: '单',
                  href: '/admin/payables',
                },
                {
                  label: '待发提成',
                  count: data.finance.pendingCommissionCount,
                  unit: '笔',
                  href: '/admin/commission-records',
                },
                {
                  label: '低库存（≤2 件）',
                  count: data.inventory.lowStock.length,
                  unit: '个 SKU',
                  href: '/admin/inventory',
                },
              ].map((row) => {
                const alert = row.count > 0
                return (
                  <Link
                    key={row.label}
                    href={row.href}
                    className={`ios-press flex items-center gap-3 rounded-2xl px-4 py-3.5 transition-colors ${
                      alert
                        ? 'bg-candy-amber-soft/70 hover:bg-candy-amber-soft'
                        : 'bg-muted/70 hover:bg-secondary'
                    }`}
                  >
                    <span
                      className={`icon-tile h-10 w-10 ${
                        alert
                          ? 'bg-white text-candy-amber'
                          : 'bg-candy-mint-soft text-candy-mint'
                      }`}
                    >
                      {alert ? (
                        <AlertTriangle className="h-4 w-4" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-muted-foreground">
                        {row.label}
                      </span>
                      <span
                        className={`mt-0.5 block text-base font-semibold tabular-nums ${
                          alert ? 'text-candy-amber' : 'text-foreground'
                        }`}
                      >
                        {row.count} {row.unit}
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
                  </Link>
                )
              })}
            </CardContent>
          </Card>

          {/* 资金与库存 */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>资金与往来</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                {[
                  {
                    label: '资金账户余额',
                    sub: `${data.finance.accountCount} 个账户`,
                    value: `¥${data.finance.accountBalance}`,
                  },
                  {
                    label: '未结应收',
                    sub: `${data.finance.receivableCount} 单`,
                    value: `¥${data.finance.receivableOutstanding}`,
                  },
                  {
                    label: '未结应付',
                    sub: `${data.finance.payableCount} 单`,
                    value: `¥${data.finance.payableOutstanding}`,
                  },
                  {
                    label: '待发提成',
                    sub: `${data.finance.pendingCommissionCount} 笔`,
                    value: `¥${data.finance.pendingCommission}`,
                  },
                ].map((row, i) => (
                  <div
                    key={row.label}
                    className={`flex items-baseline justify-between gap-3 py-3 ${
                      i > 0 ? 'border-t border-border/60' : ''
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="text-foreground/85">{row.label}</span>
                      <span className="ml-1.5 text-xs text-muted-foreground">{row.sub}</span>
                    </span>
                    <span className="shrink-0 tabular-nums font-semibold">{row.value}</span>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>库存概况</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-muted/70 p-3.5">
                    <p className="text-xs text-muted-foreground">库存金额</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">
                      ¥{data.inventory.totalCost}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-muted/70 p-3.5">
                    <p className="text-xs text-muted-foreground">在库数量</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">
                      {data.inventory.totalQuantity}
                      <span className="ml-1 text-xs font-normal text-muted-foreground">
                        件 / {data.inventory.skuCount} SKU
                      </span>
                    </p>
                  </div>
                </div>
                {inventoryOption ? (
                  <EChart
                    option={inventoryOption}
                    height={220}
                    ariaLabel="库存金额按品类占比图"
                  />
                ) : (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    暂无库存品类数据
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* 低库存明细 */}
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle>低库存明细</CardTitle>
              {data.inventory.lowStock.length > 0 && (
                <Link
                  href="/admin/inventory"
                  className="text-xs text-primary transition-opacity hover:opacity-80"
                >
                  去补货
                </Link>
              )}
            </CardHeader>
            <CardContent>
              {data.inventory.lowStock.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-center">
                  <span className="icon-tile h-12 w-12 bg-candy-mint-soft text-candy-mint">
                    <Package className="h-6 w-6" />
                  </span>
                  <p className="text-sm text-muted-foreground">库存充足，暂无低库存商品</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border/60 text-left text-xs text-muted-foreground">
                        <th className="pb-2 pr-3 font-medium">门店</th>
                        <th className="pb-2 pr-3 font-medium">商品</th>
                        <th className="pb-2 text-right font-medium">在库</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.inventory.lowStock.slice(0, 10).map((r) => (
                        <tr
                          key={`${r.storeName}-${r.sku}`}
                          className="border-b border-border/50 last:border-b-0"
                        >
                          <td className="py-2.5 pr-3 text-foreground/85">{r.storeName}</td>
                          <td className="py-2.5 pr-3">
                            {r.productName}
                            <span className="ml-1 text-xs text-muted-foreground">{r.sku}</span>
                          </td>
                          <td className="py-2.5 text-right">
                            <span
                              className={`inline-flex min-w-6 items-center justify-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                                r.quantity === 0
                                  ? 'bg-danger-soft text-danger'
                                  : 'bg-candy-amber-soft text-candy-amber'
                              }`}
                            >
                              {r.quantity}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.inventory.lowStock.length > 10 && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      仅显示前 10 条，共 {data.inventory.lowStock.length} 个 SKU
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
