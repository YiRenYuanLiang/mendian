import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { ScanInForm } from './scan-in-form'

export const dynamic = 'force-dynamic'

export default async function ScanInPage() {
  const ctx = await requirePageAuth('inventory.write')

  const [stores, products] = await Promise.all([
    prisma.store.findMany({
      where: ctx.isSuperAdmin
        ? { status: 'ACTIVE' }
        : { status: 'ACTIVE', id: { in: ctx.storeIds ?? [] } },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.product.findMany({
      where: ctx.isSuperAdmin
        ? { status: 'ACTIVE' }
        : { status: 'ACTIVE', storeId: { in: ctx.storeIds ?? [] } },
      select: {
        id: true,
        storeId: true,
        sku: true,
        name: true,
        brand: true,
        model: true,
        purchaseCost: true,
        category: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
    }),
  ])

  return (
    <div className="space-y-5">
      <PageHeader
        title="扫码入库"
        description="不走采购单，直接按商品扫描 IMEI 批量入库并建档。IMEI 全局唯一，已存在的会被拒绝。"
      />
      <ScanInForm
        stores={stores}
        products={products.map((p) => ({
          id: p.id,
          storeId: p.storeId,
          sku: p.sku,
          name: p.name,
          brand: p.brand,
          model: p.model,
          purchaseCost: p.purchaseCost?.toFixed(2) ?? null,
          categoryName: p.category.name,
        }))}
      />
    </div>
  )
}
