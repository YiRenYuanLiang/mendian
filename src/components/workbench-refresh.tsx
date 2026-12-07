'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { RefreshCw } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * 工作台数据刷新控件。
 * - 桌面端：RefreshButton 按钮 + 上次刷新时间，点击后用 router.refresh() 重新拉取服务端数据。
 * - 移动端：PullToRefresh 顶部下拉手势（下拉超过阈值松手即刷新），符合手机操作习惯。
 * 页面是 force-dynamic 的服务端组件，refresh() 会触发重新渲染而不丢失滚动位置。
 *
 * 两者拆开导出：PageHeader 的 actions 区在手机上是 display:none，
 * 若把移动端的 fixed 指示器一起放进去会被一起隐藏，所以手势层单独挂在页面顶层。
 */

function useRefresh() {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [refreshing, setRefreshing] = useState(false)

  const refresh = useCallback(() => {
    setRefreshing(true)
    startTransition(() => {
      router.refresh()
    })
  }, [router])

  // 过渡结束后收起下拉指示
  useEffect(() => {
    if (!isPending) {
      const t = setTimeout(() => setRefreshing(false), 220)
      return () => clearTimeout(t)
    }
  }, [isPending])

  return { refresh, busy: isPending || refreshing }
}

/** 桌面端：刷新按钮 + 上次刷新时间。手机上整体隐藏，不占标题区空间。 */
export function RefreshButton({ renderedAt }: { renderedAt: string }) {
  const { refresh, busy } = useRefresh()

  return (
    <div className="hidden items-center gap-2 sm:flex">
      <span className="text-xs text-muted-foreground">更新于 {renderedAt}</span>
      <button
        type="button"
        onClick={refresh}
        disabled={busy}
        aria-label="刷新数据"
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 py-1.5 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-secondary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60',
        )}
      >
        <RefreshCw className={cn('h-3.5 w-3.5', busy && 'animate-spin')} />
        刷新
      </button>
    </div>
  )
}

/** 移动端：下拉刷新（顶部指示器 + 全屏触摸手势）。挂在页面顶层即可。 */
export function PullToRefresh() {
  const { refresh, busy } = useRefresh()
  const [pull, setPull] = useState(0)
  const PULL_THRESHOLD = 72

  return (
    <>
      <div
        aria-hidden={pull === 0 && !busy}
        className={cn(
          'pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center transition-opacity duration-150 sm:hidden',
          pull > 0 || busy ? 'opacity-100' : 'opacity-0',
        )}
      >
        <div
          className="mt-2 flex items-center gap-1.5 rounded-full bg-card/95 px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-md backdrop-blur"
          style={{ transform: `translateY(${Math.max(0, pull - 20)}px)` }}
        >
          <RefreshCw
            className={cn(
              'h-3.5 w-3.5 transition-transform',
              busy && 'animate-spin',
              !busy && pull >= PULL_THRESHOLD && 'rotate-180',
            )}
          />
          {busy ? '正在刷新…' : pull >= PULL_THRESHOLD ? '松手刷新' : '下拉刷新'}
        </div>
      </div>

      <PullGesture
        onPull={setPull}
        onTrigger={refresh}
        threshold={PULL_THRESHOLD}
        disabled={busy}
      />
    </>
  )
}

/**
 * 触摸手势层：只在页面顶部且向下拉时接管，用于移动端下拉刷新。
 * 纯监听、不渲染内容，避免影响正常滚动与点击。
 */
function PullGesture({
  onPull,
  onTrigger,
  threshold,
  disabled,
}: {
  onPull: (px: number) => void
  onTrigger: () => void
  threshold: number
  disabled: boolean
}) {
  const startY = useRef<number | null>(null)
  const pulled = useRef(0)

  useEffect(() => {
    function atTop(): boolean {
      return (window.scrollY || document.documentElement.scrollTop) <= 0
    }

    function onTouchStart(e: TouchEvent) {
      if (disabled || !atTop()) {
        startY.current = null
        return
      }
      startY.current = e.touches[0]?.clientY ?? null
      pulled.current = 0
    }

    function onTouchMove(e: TouchEvent) {
      if (disabled || startY.current === null) return
      const y = e.touches[0]?.clientY ?? startY.current
      const delta = y - startY.current
      // 只处理向下的拉动，向上滚动交还给页面
      if (delta <= 0) {
        if (pulled.current !== 0) {
          pulled.current = 0
          onPull(0)
        }
        return
      }
      // 阻尼：越往下拉增量越小
      pulled.current = Math.min(threshold * 1.6, delta * 0.55)
      onPull(pulled.current)
    }

    function onTouchEnd() {
      if (disabled || startY.current === null) return
      const shouldTrigger = pulled.current >= threshold * 0.8
      startY.current = null
      if (shouldTrigger) {
        onTrigger()
      } else {
        onPull(0)
      }
      pulled.current = 0
    }

    /**
     * 手势被打断（系统手势、通知弹出、切到后台等）时浏览器只发 touchcancel，不发 touchend。
     * 缺这个处理会让 startY 一直留着、pull 停在非零值，指示器就永久挂在页头压住标题。
     */
    function onTouchCancel() {
      startY.current = null
      pulled.current = 0
      onPull(0)
    }

    // 页面被滚走或窗口失焦时同样收起，避免残留
    function onScroll() {
      if (startY.current === null && pulled.current === 0) return
      startY.current = null
      pulled.current = 0
      onPull(0)
    }

    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', onTouchCancel, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchCancel)
      window.removeEventListener('scroll', onScroll)
    }
  }, [disabled, onPull, onTrigger, threshold])

  return null
}
