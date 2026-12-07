'use client'

import { ChevronLeft, ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useMemo } from 'react'

import { MobileTabBar } from '@/components/mobile-tab-bar'
import { NavRail } from '@/components/nav-rail'
import { ICONS } from '@/lib/nav-icons'
import { findActiveHref, tabHref, TABS, type NavItem } from '@/lib/nav-shared'

type Props = {
  displayName: string
  username: string
  roleNames: string[]
  nav: NavItem[]
  children: React.ReactNode
}

/**
 * 应用外壳：桌面端左侧图标轨，手机端顶栏 + 底部图标栏。
 *
 * 导航数据只有一份（nav），三种呈现共用：桌面图标轨、手机底部标签、
 * 以及两者共用的完整菜单面板。改菜单只需要改 nav.ts。
 */
export function AppShell({ displayName, username, roleNames, nav, children }: Props) {
  const pathname = usePathname()

  // 「销售订单」与「销售开单」是父子路径，取最长匹配项，避免两个菜单同时高亮
  const activeHref = useMemo(() => findActiveHref(nav, pathname), [nav, pathname])
  const current = nav.find((item) => item.href === activeHref)
  const quick = useMemo(() => nav.filter((i) => i.quick), [nav])

  // 手机端页头：标签页落地页显示标签名，其余页面显示菜单名并带返回箭头。
  // 落地页路径（/tabs/xxx）不在 nav 里，current 必然是 undefined，
  // 所以标题必须从路径反查标签，不能靠 current?.tab（那会退化成「工作台」）。
  const tabRoot = TABS.find((t) => pathname === t.href)
  const mobileTitle = tabRoot ? tabRoot.label : current?.label ?? '元良科技'
  const backHref = tabRoot ? null : current ? tabHref(current.tab) : null

  return (
    <div className="min-h-screen lg:flex">
      <NavRail
        nav={nav}
        displayName={displayName}
        username={username}
        roleNames={roleNames}
      />

      {/* 移动端顶栏 + 内容区 */}
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        {/*
          手机端导航栏（微信式）：居中标题 + 返回箭头。
          导航能力由底部图标栏承担，页头只负责说明「你在哪」和「怎么回去」。
          右侧放快捷操作（销售开单 / 扫码入库），把高频动作放在手边。
          去掉底边框：这套风格靠投影和圆角分层，硬边会破坏柔和感。
        */}
        <header className="no-print ios-material-thick sticky top-0 z-30 flex h-12 items-center px-2 lg:hidden">
          {backHref ? (
            <Link
              href={backHref}
              aria-label="返回"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground/80 active:bg-secondary/70"
            >
              <ChevronLeft className="h-5 w-5" />
            </Link>
          ) : (
            <span className="h-9 w-9 shrink-0" />
          )}
          {/*
            标题用绝对定位居中：右侧快捷操作有 0~2 个图标，宽度不固定，
            用 flex 居中会让标题随图标数量左右偏移。
          */}
          <p className="pointer-events-none absolute left-1/2 w-[56%] -translate-x-1/2 truncate text-center text-[15px] font-semibold">
            {mobileTitle}
          </p>
          {/* 快捷操作：销售开单 / 扫码入库，按权限出现 */}
          <div className="ml-auto flex h-9 shrink-0 items-center justify-end">
            {quick.map((item) => {
              const Icon = ICONS[item.icon] ?? ICONS.dashboard
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-label={item.label}
                  title={item.label}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-primary active:bg-secondary/70"
                >
                  <Icon className="h-5 w-5" />
                </Link>
              )
            })}
          </div>
        </header>

        {/*
          桌面端位置提示：侧栏只留图标后，靠这里补充分组信息。
          页面名称由各页自己的 PageHeader 大标题承担（42/46 个页面都有），
          这里只放面包屑 —— 再加一个大标题会出现两个标题。
          标签落地页（/tabs/xxx）不在 nav 里，单独显示标签名。
        */}
        {(current || tabRoot) && (
          <div className="no-print hidden px-6 pt-5 pb-1 text-xs text-muted-foreground lg:block">
            {tabRoot ? (
              <span className="text-foreground">{tabRoot.label}</span>
            ) : current && current.group === current.label ? (
              <span className="text-foreground">{current.label}</span>
            ) : (
              current && (
                <>
                  {current.group}
                  <ChevronRight className="mx-1 inline h-3 w-3" />
                  <span className="text-foreground">{current.label}</span>
                </>
              )
            )}
          </div>
        )}

        {/*
          底部留白要同时避开两样东西：
          1. 手机手势导航条（全面屏设备浮在页面最下方）
          2. 常驻的底部胶囊图标栏（高 3.5rem + 上下留缝 0.75rem）
          否则最后一行会被压住。桌面端两者都不存在，只保留原内边距。
        */}
        <main className="min-w-0 flex-1 px-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-6 lg:pt-6 lg:pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {children}
        </main>
      </div>

      {/* 手机端底部图标栏 */}
      <MobileTabBar
        nav={nav}
        displayName={displayName}
        username={username}
        roleNames={roleNames}
      />
    </div>
  )
}
