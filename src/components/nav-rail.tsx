'use client'

import { LayoutGrid, ShieldCheck } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useMemo, useState } from 'react'

import { NavMenuPanel } from '@/components/nav-menu-panel'
import { ICONS } from '@/lib/nav-icons'
import { findActiveHref, groupNav, type NavItem } from '@/lib/nav-shared'

type Props = {
  nav: NavItem[]
  displayName: string
  username: string
  roleNames: string[]
}

/** 悬停提示的位置。必须放在滚动容器外面渲染，否则会被 overflow 裁掉。 */
type Tip = { label: string; group: string; top: number; left: number } | null

/**
 * 桌面端图标轨：只留图标，选中项才显示名称，其余靠悬停提示。
 *
 * 轨顶留一个「菜单」按钮打开带搜索的完整菜单：导航有 45 项，
 * 纯图标在「想不起某个功能叫什么」时无从下手，图标轨负责快、完整菜单负责找。
 */
export function NavRail({ nav, displayName, username, roleNames }: Props) {
  const pathname = usePathname()
  const [tip, setTip] = useState<Tip>(null)
  // 轨道是否处于展开态。展开靠 CSS :hover，但提示的显隐要在 React 里判断，
  // 所以这里用鼠标进出事件镜像一份。
  const [expanded, setExpanded] = useState(false)
  // 记录面板是在哪个路径下打开的：换页后它自然失效，
  // 不需要 effect 里 setState（lint 禁止），也不会盖在新页面上。
  const [openedAt, setOpenedAt] = useState<string | null>(null)
  const open = openedAt === pathname

  const activeHref = useMemo(() => findActiveHref(nav, pathname), [nav, pathname])
  const groups = useMemo(() => groupNav(nav), [nav])
  // 快捷操作只接真实存在的页面：销售开单、扫码入库（按权限出现）
  const quick = useMemo(() => nav.filter((i) => i.quick), [nav])

  const closePanel = useCallback(() => setOpenedAt(null), [])

  const showTip = useCallback((el: HTMLElement, group: string, label: string) => {
    const r = el.getBoundingClientRect()
    setTip({ group, label, top: r.top + r.height / 2, left: r.right + 8 })
  }, [])

  const hideTip = useCallback(() => setTip(null), [])

  return (
    <>
      {/*
        外层占位固定 4.5rem，决定内容区宽度；内层 .nav-rail 绝对定位，
        悬停时向右展开浮在内容之上 —— 侧栏变宽若参与布局，每次悬停都会
        挤压右侧表格触发重排，列宽和滚动位置会跳。

        外层上下左各留 0.75rem 缝，让轨道成为浮在渐变底上的白色圆角面板，
        而不是一条贴边的实心条。
      */}
      <div className="no-print relative hidden w-[4.5rem] shrink-0 lg:block">
        <aside
          className="nav-rail absolute inset-y-3 left-3 z-40 flex flex-col"
          onMouseEnter={() => setExpanded(true)}
          onMouseLeave={() => {
            setExpanded(false)
            hideTip()
          }}
          // 键盘 Tab 进轨道时 CSS :focus-within 同样会展开，这里同步状态，
          // 否则展开后悬停提示还会盖在文字列表上
          onFocus={() => setExpanded(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setExpanded(false)
          }}
        >
          <div className="rail-item flex h-14 w-full shrink-0">
            <span className="rail-icon">
              <ShieldCheck className="h-5 w-5 shrink-0 text-primary" />
            </span>
            <span className="rail-label truncate text-sm font-semibold">元良科技</span>
          </div>

          {/* 快捷操作：高频动作放在手边，不用先找菜单 */}
          {quick.length > 0 && (
            <div className="flex w-full shrink-0 flex-col gap-1 px-1.5 pb-2">
              {quick.map((item) => {
                const Icon = ICONS[item.icon] ?? ICONS.dashboard
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-label={item.label}
                    onMouseEnter={(e) => showTip(e.currentTarget, '快捷操作', item.label)}
                    onMouseLeave={hideTip}
                    onFocus={(e) => showTip(e.currentTarget, '快捷操作', item.label)}
                    onBlur={hideTip}
                    className="rail-item flex w-full py-1 text-primary transition-colors hover:bg-secondary/70"
                  >
                    <span className="rail-icon bg-candy-blue-soft">
                      <Icon className="h-4 w-4 shrink-0" />
                    </span>
                    <span className="rail-label truncate">{item.label}</span>
                  </Link>
                )
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => setOpenedAt(pathname)}
            aria-label="打开完整菜单"
            onMouseEnter={(e) => showTip(e.currentTarget, '', '全部菜单')}
            onMouseLeave={hideTip}
            className="rail-item mx-1.5 flex w-[calc(100%-0.75rem)] shrink-0 py-1 text-foreground/70 transition-colors hover:bg-secondary/70 hover:text-foreground"
          >
            <span className="rail-icon">
              <LayoutGrid className="h-5 w-5 shrink-0" />
            </span>
            <span className="rail-label truncate">全部菜单</span>
          </button>

          {/* 图标轨：折叠时分组间用细线分隔，展开后显示组名 */}
          <div className="w-full flex-1 overflow-y-auto px-1.5 py-2">
            {groups.map(([group, items], gi) => (
              <div key={group} className={gi > 0 ? 'mt-1 border-t border-border/50 pt-1' : ''}>
                <p className="rail-group px-3 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {group}
                </p>
                {items.map((item) => {
                  const Icon = ICONS[item.icon] ?? ICONS.dashboard
                  const active = item.href === activeHref
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                      data-active={active}
                      onMouseEnter={(e) => showTip(e.currentTarget, group, item.label)}
                      onMouseLeave={hideTip}
                      onFocus={(e) => showTip(e.currentTarget, group, item.label)}
                      onBlur={hideTip}
                      className="rail-item flex w-full py-1 text-foreground/70 transition-colors hover:bg-secondary/70 hover:text-foreground data-[active=true]:font-medium data-[active=true]:text-primary"
                    >
                      <span className="rail-icon">
                        <Icon className="h-5 w-5 shrink-0" />
                      </span>
                      {/* 折叠态只有选中项显示名称，展开后全部显示 */}
                      <span className="rail-label w-full truncate font-medium">{item.label}</span>
                    </Link>
                  )
                })}
              </div>
            ))}
          </div>

          {/* 账号区：折叠时只留头像，展开后显示名称与角色 */}
          <button
            type="button"
            onClick={() => setOpenedAt(pathname)}
            aria-label={`账号：${displayName}`}
            onMouseEnter={(e) =>
              showTip(e.currentTarget, roleNames.join('、') || username, displayName)
            }
            onMouseLeave={hideTip}
            className="rail-account mx-1.5 mb-2 mt-1 flex w-[calc(100%-0.75rem)] shrink-0 items-center justify-center py-1"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-candy-blue-soft text-xs font-semibold text-primary">
              {displayName.slice(0, 1) || username.slice(0, 1).toUpperCase()}
            </span>
            <span className="rail-account-text min-w-0">
              <span className="block truncate text-sm font-medium">{displayName}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {roleNames.join('、') || username}
              </span>
            </span>
          </button>
        </aside>
      </div>

      {/*
        悬停提示只在折叠态出现：轨道展开后名称已经可见，
        再弹提示会盖住右侧内容。CSS :hover 无法在 React 里读取，
        所以由轨道自身监听鼠标进出切换。
      */}
      {tip && !open && !expanded && (
        <div
          role="tooltip"
          style={{ top: tip.top, left: tip.left }}
          className="pointer-events-none fixed z-50 -translate-y-1/2 whitespace-nowrap rounded-lg bg-foreground px-2.5 py-1.5 text-xs text-background shadow-lg"
        >
          {tip.group && <span className="opacity-65">{tip.group} · </span>}
          <span>{tip.label}</span>
        </div>
      )}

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
