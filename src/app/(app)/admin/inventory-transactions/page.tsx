import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { TransactionsView } from './transactions-view'

export const dynamic = 'force-dynamic'

export default async function TransactionsPage() {
  const ctx = await requirePageAuth('inventory.read')

  const [stores, rows, total] = await Promise.all([
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.inventoryTransaction.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      include: {
        store: { select: { name: true } },
        product: { select: { sku: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.inventoryTransaction.count({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="库存流水"
        description={<>
          每一笔库存数量变动的不可修改记录，可追溯至原始单据。数据库层面禁止修改与删除。当前共 {total} 条（显示最近 100 条）。
        </>}
      />
      <TransactionsView
        stores={stores}
        initialItems={rows.map((r) => ({
          storeName: r.store.name,
          sku: r.product.sku,
          productName: r.product.name,
          type: r.type,
          quantity: r.quantity,
          beforeQty: r.beforeQty,
          afterQty: r.afterQty,
          unitCost: r.unitCost.toFixed(4),
          amount: r.amount.toFixed(2),
          documentNo: r.documentNo,
          reason: r.reason,
          operator: r.operator,
          createdAt: r.createdAt.toISOString(),
        }))}
      />
    </div>
  )
}
