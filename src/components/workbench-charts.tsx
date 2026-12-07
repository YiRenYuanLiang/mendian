'use client'

import { CHART_COLORS, EChart } from '@/components/echart'

export type TrendPoint = {
  date: string
  salesAmount: number
  grossProfit: number
  netProfit: number
}

export type StoreShare = {
  name: string
  salesAmount: number
}

/** 近 7 天营收与毛利趋势（折线）。 */
export function SalesTrendChart({ data }: { data: TrendPoint[] }) {
  const option = {
    tooltip: { trigger: 'axis' },
    // 图例放在左上并缩小，手机上不与右侧绘图区争空间
    legend: {
      top: 0,
      left: 0,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 10,
      itemGap: 12,
      textStyle: { fontSize: 11 },
    },
    grid: { top: 28, left: 4, right: 8, bottom: 4, containLabel: true },
    xAxis: {
      type: 'category',
      data: data.map((d) => d.date.slice(5)),
      boundaryGap: false,
      axisLabel: { fontSize: 10, margin: 8 },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      splitNumber: 3,
      axisLabel: {
        fontSize: 10,
        formatter: (v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : `${v}`),
      },
    },
    series: [
      {
        name: '营业额',
        type: 'line',
        smooth: true,
        symbolSize: 6,
        itemStyle: { color: CHART_COLORS.income },
        lineStyle: { width: 2.5 },
        areaStyle: { opacity: 0.08 },
        data: data.map((d) => d.salesAmount),
      },
      {
        name: '毛利',
        type: 'line',
        smooth: true,
        symbolSize: 6,
        itemStyle: { color: CHART_COLORS.profit },
        lineStyle: { width: 2.5 },
        data: data.map((d) => d.grossProfit),
      },
    ],
  }

  return (
    <EChart
      option={option}
      // 手机上压到 192px，减少首屏占用；宽屏保持 240px
      heightClassName="h-48 sm:h-60"
      ariaLabel={`近 ${data.length} 天营业额与毛利趋势图`}
    />
  )
}

/** 门店营业额占比（环形图）。 */
export function StoreShareChart({ data }: { data: StoreShare[] }) {
  const total = data.reduce((acc, d) => acc + d.salesAmount, 0)

  const option = {
    tooltip: {
      trigger: 'item',
      formatter: (p: { name: string; value: number }) =>
        `${p.name}<br/>¥${p.value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}（${
          total > 0 ? ((p.value / total) * 100).toFixed(1) : '0'
        }%）`,
    },
    legend: {
      bottom: 0,
      icon: 'circle',
      itemWidth: 8,
      itemHeight: 8,
      itemGap: 10,
      textStyle: { fontSize: 11 },
    },
    color: CHART_COLORS.series,
    series: [
      {
        type: 'pie',
        radius: ['46%', '70%'],
        center: ['50%', '44%'],
        avoidLabelOverlap: true,
        itemStyle: { borderRadius: 6, borderColor: 'transparent', borderWidth: 2 },
        label: { show: false },
        data: data.map((d) => ({ name: d.name, value: d.salesAmount })),
      },
    ],
  }

  return (
    <EChart
      option={option}
      heightClassName="h-48 sm:h-60"
      ariaLabel="本月各门店营业额占比图"
    />
  )
}
