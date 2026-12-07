import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { TransfersManager } from './transfers-manager'

export const dynamic = 'force-dynamic'

export default async function TransfersPage() {
  const ctx = await requirePageAuth('inventory.read')

  const where = ctx.isSuperAdmin
    ? {}
    : { OR: [
        { fromStoreId: { in: ctx.storeIds ?? [] } },
        { toStoreId: { in: ctx.storeIds ?? [] } },
      ] }

  const [stores, products, transfers] = await Promise.all([
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.product.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      select: { id: true, storeId: true, sku: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.inventoryTransfer.findMany({
      where,
      include: {
        fromStore: { select: { name: true } },
        toStore: { select: { name: true } },
        _count: { select: { items: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="门店调拨"
        description={<>
          商品在门店间调拨。调出与调入在同一事务内完成，源门店按移动加权平均成本结转。
        </>}
      />
      <TransfersManager
        stores={stores}
        products={products}
        initialTransfers={transfers.map((t) => ({
          id: t.id,
          transferNo: t.transferNo,
          fromStoreName: t.fromStore.name,
          toStoreName: t.toStore.name,
          status: t.status,
          transferDate: t.transferDate.toISOString().slice(0, 10),
          itemCount: t._count.items,
        }))}
        canWrite={ctx.permissions.has('inventory.write') || ctx.isSuperAdmin}
        defaultStoreId={ctx.isSuperAdmin ? stores[0]?.id ?? '' : (ctx.storeIds?.[0] ?? '')}
      />
    </div>
  )
}
