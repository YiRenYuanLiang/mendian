import { TabListPage } from '@/components/tab-list-page'
import { requirePageAuth } from '@/lib/auth'
import { buildNav } from '@/lib/nav'

export const dynamic = 'force-dynamic'

/** 「报表」标签页落地页：经营分析与财务两个分组。 */
export default async function ReportsTabPage() {
  const ctx = await requirePageAuth()
  const items = buildNav(ctx).filter((i) => i.tab === 'reports')

  return <TabListPage title="报表" items={items} />
}
