import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { SalesStatsView } from './sales-stats-view'

export const dynamic = 'force-dynamic'

export default async function SalesStatsPage() {
  const ctx = await requirePageAuth('sale.read')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="销售统计"
        description={<>
          按门店、支付方式、销售员汇总销售额、成本与毛利。金额口径为已扣退货后的净销售额。
        </>}
      />
      <SalesStatsView stores={stores} />
    </div>
  )
}
