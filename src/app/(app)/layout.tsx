import { redirect } from 'next/navigation'

import { AppShell } from '@/components/app-shell'
import { getAuthContext } from '@/lib/auth'
import { buildNav } from '@/lib/nav'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getAuthContext()
  if (!ctx) redirect('/login')

  // 菜单定义集中在 lib/nav.ts：桌面侧边栏与手机底部标签页共用同一份数据，
  // 按权限过滤的逻辑也只有一处。
  const nav = buildNav(ctx)

  return (
    <AppShell
      displayName={ctx.displayName}
      username={ctx.username}
      roleNames={ctx.roleNames}
      nav={nav}
    >
      {children}
    </AppShell>
  )
}
