import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { StoreCompareView } from './store-compare-view'

export const dynamic = 'force-dynamic'

export default async function StoreComparePage() {
  const ctx = await requirePageAuth('report.view')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="门店对比"
        description={<>
          对比各门店销售、毛利、费用、经营净利、库存、往来与人均产出。仅显示有权访问的门店。
        </>}
      />
      <StoreCompareView stores={stores} />
    </div>
  )
}
