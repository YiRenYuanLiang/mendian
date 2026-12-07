import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { PurchaseOrdersManager } from './purchase-orders-manager'

export const dynamic = 'force-dynamic'

export default async function PurchaseOrdersPage() {
  const ctx = await requirePageAuth('purchase.read')

  const [stores, products, suppliers, orders] = await Promise.all([
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.product.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      select: { id: true, storeId: true, sku: true, name: true, brand: true, model: true, salePrice: true },
      orderBy: { name: 'asc' },
    }),
    prisma.supplier.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      select: { id: true, storeId: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.purchaseOrder.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      include: {
        store: { select: { name: true } },
        supplier: { select: { name: true } },
        _count: { select: { items: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="采购订单"
        description={<>
          采购下单、入库与退货。入库/退货在同一事务内更新库存并生成不可修改的库存流水。
        </>}
      />
      <PurchaseOrdersManager
        stores={stores}
        products={products.map((p) => ({
          id: p.id, storeId: p.storeId, sku: p.sku, name: p.name,
          brand: p.brand, model: p.model,
        }))}
        suppliers={suppliers}
        initialOrders={orders.map((o) => ({
          id: o.id,
          orderNo: o.orderNo,
          storeId: o.storeId,
          storeName: o.store.name,
          supplierName: o.supplier.name,
          status: o.status,
          orderDate: o.orderDate.toISOString().slice(0, 10),
          totalAmount: o.totalAmount.toFixed(2),
          receivedAmount: o.receivedAmount.toFixed(2),
          itemCount: o._count.items,
        }))}
        canWrite={ctx.permissions.has('purchase.write') || ctx.isSuperAdmin}
        defaultStoreId={ctx.isSuperAdmin ? stores[0]?.id ?? '' : (ctx.storeIds?.[0] ?? '')}
      />
    </div>
  )
}
