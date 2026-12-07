import { TabListPage } from '@/components/tab-list-page'
import { requirePageAuth } from '@/lib/auth'
import { buildNav } from '@/lib/nav'

export const dynamic = 'force-dynamic'

/** 「业务」标签页落地页：销售开单、扫码入库置顶，下面是各业务分组。 */
export default async function BusinessTabPage() {
  const ctx = await requirePageAuth()
  const all = buildNav(ctx).filter((i) => i.tab === 'business')

  return (
    <TabListPage
      title="业务"
      items={all.filter((i) => !i.quick)}
      quick={all.filter((i) => i.quick)}
    />
  )
}
