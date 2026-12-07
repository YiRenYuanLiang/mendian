import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { SalesOrdersManager } from './sales-orders-manager'

export const dynamic = 'force-dynamic'

export default async function SalesOrdersPage() {
  const ctx = await requirePageAuth('sale.read')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="销售订单"
        description={<>
          销售单据、收款明细与退货退款记录。退货会回增库存、冲减提成并生成反向财务流水。
        </>}
      />
      <SalesOrdersManager stores={stores} canWrite={ctx.isSuperAdmin || ctx.permissions.has('sale.write')} />
    </div>
  )
}
