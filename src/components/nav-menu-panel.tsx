'use client'

import { LogOut, Search, ShieldCheck, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'

import { ICONS } from '@/lib/nav-icons'
import { groupNav, type NavItem } from '@/lib/nav-shared'

type Props = {
  nav: NavItem[]
  activeHref: string
  displayName: string
  username: string
  roleNames: string[]
  onClose: () => void
}

/**
 * 完整菜单面板：图标轨的「查找出口」。
 *
 * 桌面图标轨和手机底部图标栏共用这一份。根因是导航有 45 项，
 * 只留图标时一旦想不起某个功能叫什么就无从下手，必须留一个带搜索的完整列表。
 */
export function NavMenuPanel({
  nav,
  activeHref,
  displayName,
  username,
  roleNames,
  onClose,
}: Props) {
  const router = useRouter()
  const [keyword, setKeyword] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)

  const groups = useMemo(() => groupNav(nav), [nav])
  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return groups
    return groups
      .map(([group, items]) => [group, items.filter((i) => i.label.toLowerCase().includes(kw))] as const)
      .filter(([, items]) => items.length > 0)
  }, [groups, keyword])

  // 锁住背景滚动 + Esc 关闭
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
      router.push('/login')
      router.refresh()
    } catch {
      setLoggingOut(false)
    }
  }

  return (
    <div className="no-print fixed inset-0 z-50 flex">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="完整菜单"
        className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-background shadow-xl"
      >
        <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <span className="text-sm font-semibold">元良科技</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭菜单"
            className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="shrink-0 px-3 pb-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索菜单"
              autoFocus
              className="h-9 w-full rounded-xl bg-secondary/80 pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {filtered.length === 0 && (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground">没有匹配的菜单</p>
          )}
          {filtered.map(([group, items]) => (
            <div key={group} className="mb-4">
              <p className="px-3 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {group}
              </p>
              <div className="flex flex-col gap-0.5">
                {items.map((item) => {
                  const Icon = ICONS[item.icon] ?? ICONS.dashboard
                  const active = item.href === activeHref
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={onClose}
                      className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors ${
                        active
                          ? 'bg-primary font-medium text-primary-foreground shadow-sm'
                          : 'text-foreground/75 hover:bg-secondary/70 hover:text-foreground'
                      }`}
                    >
                      {/* 选中项是实心蓝底，图标必须反白，否则和底色糊成一片 */}
                      <Icon
                        className={`h-4 w-4 shrink-0 ${active ? 'text-primary-foreground' : ''}`}
                      />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="shrink-0 border-t border-border/60 px-4 py-3">
          <p className="truncate text-sm font-medium">{displayName}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {roleNames.join('、') || username}
          </p>
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="mt-2 flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
          >
            <LogOut className="h-4 w-4" />
            {loggingOut ? '退出中…' : '退出登录'}
          </button>
        </div>
      </div>
    </div>
  )
}
