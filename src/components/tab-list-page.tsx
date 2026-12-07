'use client'

import { ChevronRight, LogOut, Search } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'

import { ICONS } from '@/lib/nav-icons'
import { groupNav, type NavItem } from '@/lib/nav-shared'

type Props = {
  /** 标题（页头已显示，这里用于无障碍与搜索占位） */
  title: string
  items: NavItem[]
  /** 顶部置顶的高频入口 */
  quick?: NavItem[]
  /** 「我的」页顶部账号卡片 */
  account?: {
    displayName: string
    username: string
    roleNames: string[]
  }
}

/**
 * 微信式分组列表：整行可点、右侧箭头、组间留白。
 * 承载原本藏在侧滑抽屉里的菜单项，是标签页的落地内容。
 */
export function TabListPage({ title, items, quick, account }: Props) {
  const router = useRouter()
  const [keyword, setKeyword] = useState('')
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  const groups = useMemo(() => groupNav(items), [items])

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return groups
    return groups
      .map(([group, list]) => [group, list.filter((i) => i.label.toLowerCase().includes(kw))] as const)
      .filter(([, list]) => list.length > 0)
  }, [groups, keyword])

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
      router.push('/login')
      router.refresh()
    } catch {
      setLoggingOut(false)
      setConfirmLogout(false)
    }
  }

  return (
    <div className="space-y-5">
      {account && (
        <div className="flex items-center gap-3 rounded-2xl bg-card px-4 py-4 ios-shadow">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-lg font-semibold text-primary">
            {account.displayName.slice(0, 1) || account.username.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">{account.displayName}</p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {account.roleNames.join('、') || account.username}
            </p>
          </div>
        </div>
      )}

      {quick && quick.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {quick.map((item) => {
            const Icon = ICONS[item.icon] ?? ICONS.dashboard
            return (
              <Link
                key={item.href}
                href={item.href}
                className="ios-press flex items-center gap-2.5 rounded-2xl bg-primary px-4 py-3.5 text-sm font-medium text-primary-foreground ios-shadow"
              >
                {/* 实心蓝底上的图标反白 */}
                <Icon className="h-4 w-4 shrink-0 text-primary-foreground" />
                <span className="truncate">{item.label}</span>
              </Link>
            )
          })}
        </div>
      )}

      {/* 菜单多时给出搜索，替代原先抽屉里的搜索框 */}
      {items.length > 6 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={`搜索${title}`}
            aria-label={`搜索${title}`}
            className="h-10 w-full rounded-xl bg-secondary/80 pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          />
        </div>
      )}

      {filtered.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">没有匹配的功能</p>
      )}

      {filtered.map(([group, list]) => (
        <section key={group}>
          <h2 className="mb-2 px-1 text-xs font-medium text-muted-foreground">{group}</h2>
          <div className="overflow-hidden rounded-2xl bg-card ios-shadow">
            {list.map((item, idx) => {
              const Icon = ICONS[item.icon] ?? ICONS.dashboard
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`ios-press flex items-center gap-3 px-4 py-3.5 text-sm ${
                    idx > 0 ? 'border-t border-border/50' : ''
                  }`}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-secondary/80 text-foreground/70">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
                </Link>
              )
            })}
          </div>
        </section>
      ))}

      {account && (
        <div className="pt-1">
          {!confirmLogout ? (
            <button
              type="button"
              onClick={() => setConfirmLogout(true)}
              className="ios-press flex w-full items-center justify-center gap-2 rounded-2xl bg-card py-3.5 text-sm text-muted-foreground ios-shadow"
            >
              <LogOut className="h-4 w-4" />
              退出登录
            </button>
          ) : (
            <div className="overflow-hidden rounded-2xl bg-card ios-shadow">
              <p className="px-4 pt-3.5 text-center text-xs text-muted-foreground">
                退出后需要重新输入账号密码
              </p>
              <div className="flex border-t border-border/50">
                <button
                  type="button"
                  onClick={() => setConfirmLogout(false)}
                  disabled={loggingOut}
                  className="flex-1 py-3.5 text-sm text-muted-foreground"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="flex-1 border-l border-border/50 py-3.5 text-sm font-medium text-destructive"
                >
                  {loggingOut ? '退出中…' : '确认退出'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
