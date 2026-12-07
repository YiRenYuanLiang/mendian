'use client'

import { useEffect, useRef } from 'react'
import type { EChartsCoreOption, ECharts } from 'echarts/core'

type Props = {
  option: EChartsCoreOption
  /** 固定像素高度；与 heightClassName 同时传入时以 heightClassName 为准 */
  height?: number
  /**
   * 响应式高度类（如 `h-48 sm:h-60`）。传入后不再写 inline height，
   * 让图表在手机上更矮、宽屏保持原有高度。
   */
  heightClassName?: string
  className?: string
  /** 图表无障碍描述，同时作为无数据时的兜底提示 */
  ariaLabel: string
}

/**
 * ECharts 客户端封装：按需注册组件、跟随容器宽度自适应、卸载时销毁。
 * 主题色从 CSS 变量读取，保证与站点配色一致。
 */
export function EChart({
  option,
  height = 280,
  heightClassName,
  className,
  ariaLabel,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<ECharts | null>(null)

  useEffect(() => {
    let disposed = false
    let observer: ResizeObserver | null = null

    async function init() {
      const el = containerRef.current
      if (!el) return

      const [
        core,
        charts,
        components,
        renderers,
      ] = await Promise.all([
        import('echarts/core'),
        import('echarts/charts'),
        import('echarts/components'),
        import('echarts/renderers'),
      ])

      if (disposed) return

      core.use([
        charts.LineChart,
        charts.BarChart,
        charts.PieChart,
        components.GridComponent,
        components.TooltipComponent,
        components.LegendComponent,
        components.TitleComponent,
        components.DatasetComponent,
        renderers.CanvasRenderer,
      ])

      const styles = getComputedStyle(document.documentElement)
      const foreground = styles.getPropertyValue('--foreground').trim() || '#18181b'
      const muted = styles.getPropertyValue('--muted-foreground').trim() || '#71717a'
      const border = styles.getPropertyValue('--border').trim() || '#e4e4e7'

      const chart = core.init(el, undefined, { renderer: 'canvas' })
      chartRef.current = chart

      const themed: EChartsCoreOption = {
        textStyle: { color: foreground, fontFamily: 'inherit' },
        tooltip: {
          backgroundColor: '#ffffff',
          borderColor: border,
          textStyle: { color: foreground },
        },
        ...option,
      }

      // 坐标轴与图例统一使用站点配色（若调用方未显式覆盖）
      const axisDefaults = {
        axisLine: { lineStyle: { color: border } },
        axisLabel: { color: muted },
        splitLine: { lineStyle: { color: border, type: 'dashed' as const } },
      }
      const grid = themed.grid as Record<string, unknown> | undefined
      if (grid !== undefined || themed.xAxis !== undefined || themed.yAxis !== undefined) {
        themed.xAxis = applyAxisDefaults(themed.xAxis, axisDefaults)
        themed.yAxis = applyAxisDefaults(themed.yAxis, axisDefaults)
      }
      if (themed.legend !== undefined) {
        themed.legend = {
          textStyle: { color: muted },
          ...(themed.legend as Record<string, unknown>),
        }
      }

      chart.setOption(themed, true)

      observer = new ResizeObserver(() => {
        chart.resize()
      })
      observer.observe(el)
    }

    void init()

    return () => {
      disposed = true
      observer?.disconnect()
      chartRef.current?.dispose()
      chartRef.current = null
    }
    // option 变化时整体重建，避免残留旧系列
  }, [option])

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={ariaLabel}
      className={[className, heightClassName].filter(Boolean).join(' ') || undefined}
      style={
        heightClassName
          ? { width: '100%' }
          : { width: '100%', height: `${height}px` }
      }
    />
  )
}

function applyAxisDefaults(
  axis: unknown,
  defaults: Record<string, unknown>,
): unknown {
  if (axis === undefined) return undefined
  if (Array.isArray(axis)) {
    return axis.map((a) => ({ ...defaults, ...(a as Record<string, unknown>) }))
  }
  return { ...defaults, ...(axis as Record<string, unknown>) }
}

/**
 * 报表统一配色：糖果色（与设计稿一致）。
 * 图表系列不代表涨跌方向，所以用糖果色；
 * 金额涨跌的红绿语义由各页面的文字色承担，不在这里。
 */
export const CHART_COLORS = {
  primary: '#3b9eff',
  income: '#ff7eb6',
  expense: '#2fc99a',
  profit: '#6b7cff',
  neutral: '#8a94a8',
  series: [
    '#3b9eff',
    '#ff7eb6',
    '#2fc99a',
    '#ffab2e',
    '#6b7cff',
    '#2fbdd6',
    '#e5484d',
    '#8a94a8',
  ],
}
