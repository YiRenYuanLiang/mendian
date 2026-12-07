'use client'

import { LayoutGrid } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useMemo, useState } from 'react'

import { NavMenuPanel } from '@/components/nav-menu-panel'
import { ICONS } from '@/lib/nav-icons'
import { findActiveHref, TABS, type NavItem, type NavTab } from '@/lib/nav-shared'

type Props = {
  nav: NavItem[]
  displayName: string
  username: string
  roleNames: string[]
}

/**
 * 手机端底部图标栏。
 *
 * 四个常驻标签只留图标，选中项才显示名称（入口多也能保持紧凑）；
 * 触屏没有悬停，所以最右侧固定一个「菜单」按钮，打开带搜索的完整菜单，
 * 用来找「想不起叫什么」的功能 —— 这是图标化的查找出口，不能省。
 */
export function MobileTabBar({ nav, displayName, username, roleNames }: Props) {
  const pathname = usePathname()
  // 记录面板是在哪个路径下打开的：换页后自然失效，
  // 不需要 effect 里 setState（lint 禁止），也不会盖在新页面上。
  const [openedAt, setOpenedAt] = useState<string | null>(null)
  const open = openedAt === pathname

  const activeHref = useMemo(() => findActiveHref(nav, pathname), [nav, pathname])
  const closePanel = useCallback(() => setOpenedAt(null), [])

  // 当前路径属于哪个标签：深入子页面时标签仍高亮
  const activeTab: NavTab = useMemo(() => {
    const best = nav.find((i) => i.href === activeHref)
    if (best) return best.tab
    // 标签页落地页本身（/tabs/xxx）
    const tab = TABS.find((t) => pathname === t.href || pathname.startsWith(`${t.href}/`))
    return tab?.key ?? 'workbench'
  }, [nav, activeHref, pathname])

  // 没有任何菜单项的标签直接隐藏，避免让人以为功能坏了
  const visible = useMemo(
    () =>
      TABS.filter((t) => {
        if (t.key === 'workbench') return true
        if (t.href === pathname) return true
        return nav.some((i) => i.tab === t.key)
      }),
    [nav, pathname],
  )

  return (
    <>
      {/*
        底栏做成浮在渐变底上的白色胶囊面板（四边留缝），
        选中项是浅蓝圆角块 + 蓝色图标，与桌面图标轨同一套语言。
      */}
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
        aria-label="主导航"
      >
        <div className="ios-shadow flex h-14 items-stretch gap-1 rounded-full bg-card/95 px-2 backdrop-blur-md">
          {visible.map((t) => {
            const Icon = ICONS[t.icon] ?? ICONS.dashboard
            const active = t.key === activeTab
            return (
              <Link
                key={t.key}
                href={t.href}
                aria-label={t.label}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
                  active ? 'font-medium text-primary' : 'text-muted-foreground'
                }`}
              >
                <span
                  className={`flex h-8 w-11 items-center justify-center rounded-full transition-colors ${
                    active ? 'bg-candy-blue-soft' : ''
                  }`}
                >
                  <Icon className="h-5 w-5" />
                </span>
                {/* 只有选中项显示名称 */}
                {active && <span>{t.label}</span>}
              </Link>
            )
          })}
          <button
            type="button"
            onClick={() => setOpenedAt(pathname)}
            aria-label="打开完整菜单"
            className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-muted-foreground transition-colors"
          >
            <span className="flex h-8 w-11 items-center justify-center rounded-full">
              <LayoutGrid className="h-5 w-5" />
            </span>
            <span>菜单</span>
          </button>
        </div>
      </nav>

      {open && (
        <NavMenuPanel
          nav={nav}
          activeHref={activeHref}
          displayName={displayName}
          username={username}
          roleNames={roleNames}
          onClose={closePanel}
        />
      )}
    </>
  )
}
