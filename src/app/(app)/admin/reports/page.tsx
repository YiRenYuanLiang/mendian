import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { DashboardView } from './dashboard-view'

export const dynamic = 'force-dynamic'

export default async function ReportsDashboardPage() {
  const ctx = await requirePageAuth('report.view')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="经营看板"
        description={<>
          今日与本月关键指标、近 30 天销售趋势、资金与库存概况、待办预警。数据实时读取数据库。
        </>}
      />
      <DashboardView stores={stores} />
    </div>
  )
}
