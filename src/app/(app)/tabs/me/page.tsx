import { TabListPage } from '@/components/tab-list-page'
import { requirePageAuth } from '@/lib/auth'
import { buildNav } from '@/lib/nav'

export const dynamic = 'force-dynamic'

/** 「我的」标签页落地页：账号卡片、协同、系统设置与退出登录。 */
export default async function MeTabPage() {
  const ctx = await requirePageAuth()
  const items = buildNav(ctx).filter((i) => i.tab === 'me')

  return (
    <TabListPage
      title="我的"
      items={items}
      account={{
        displayName: ctx.displayName,
        username: ctx.username,
        roleNames: ctx.roleNames,
      }}
    />
  )
}
