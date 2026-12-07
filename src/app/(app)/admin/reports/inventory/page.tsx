import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { InventoryReportView } from './inventory-report-view'

export const dynamic = 'force-dynamic'

export default async function InventoryReportPage() {
  const ctx = await requirePageAuth('report.view')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="库存分析"
        description={<>
          库存金额与结构、库龄分布、滞销清单与周转率。库龄按该门店该商品最近一次入库日期计算。
        </>}
      />
      <InventoryReportView stores={stores} />
    </div>
  )
}
