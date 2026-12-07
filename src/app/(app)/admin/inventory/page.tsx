import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { InventoryView } from './inventory-view'

export const dynamic = 'force-dynamic'

export default async function InventoryPage() {
  const ctx = await requirePageAuth('inventory.read')

  const [stores, rows] = await Promise.all([
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.inventory.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      include: {
        store: { select: { name: true } },
        product: { select: { sku: true, name: true, brand: true, model: true, category: { select: { name: true } } } },
      },
      orderBy: [{ quantity: 'asc' }, { totalCost: 'desc' }],
      take: 500,
    }),
  ])

  const items = rows.map((r) => ({
    storeId: r.storeId,
    storeName: r.store.name,
    sku: r.product.sku,
    productName: r.product.name,
    brand: r.product.brand,
    model: r.product.model,
    categoryName: r.product.category.name,
    quantity: r.quantity,
    lockedQuantity: r.lockedQuantity,
    avgCost: r.avgCost.toFixed(4),
    totalCost: r.totalCost.toFixed(2),
  }))

  return (
    <div className="space-y-6">
      <PageHeader
        title="库存台账"
        description={<>
          按门店与商品汇总的当前库存。成本为移动加权平均，每笔变动可在「库存流水」追溯。
        </>}
      />
      <InventoryView stores={stores} initialItems={items} />
    </div>
  )
}
