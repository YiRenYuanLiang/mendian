import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { SerialsManager } from './serials-manager'

export const dynamic = 'force-dynamic'

export default async function SerialNumbersPage() {
  const ctx = await requirePageAuth('product.read')

  const [products, stores] = await Promise.all([
    prisma.product.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      select: { id: true, sku: true, name: true, storeId: true },
      orderBy: { name: 'asc' },
    }),
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
  ])

  return (
    <div className="space-y-5">
      <PageHeader
        title="设备档案"
        description="按 IMEI 管理单台设备，二手机每台独立建档。IMEI 与 IMEI2 全局唯一。"
      />
      <SerialsManager
        products={products}
        stores={stores}
        canWrite={ctx.permissions.has('product.write') || ctx.isSuperAdmin}
        defaultStoreId={ctx.isSuperAdmin ? '' : (ctx.storeIds?.[0] ?? '')}
      />
    </div>
  )
}
