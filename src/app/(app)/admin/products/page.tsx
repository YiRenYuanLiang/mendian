import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { ProductsManager } from './products-manager'

export const dynamic = 'force-dynamic'

export default async function ProductsPage() {
  const ctx = await requirePageAuth('product.read')

  const [categories, stores, suppliers] = await Promise.all([
    prisma.productCategory.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        sortOrder: true,
        isSystem: true,
        _count: { select: { products: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.supplier.findMany({ select: { id: true, name: true, storeId: true }, orderBy: { name: 'asc' } }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="商品档案"
        description={<>
          管理新手机、二手机、配件等商品档案。二手机单台 IMEI 档案在「设备档案」中维护。
        </>}
      />
      <ProductsManager
        categories={categories.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          description: c.description,
          sortOrder: c.sortOrder,
          isSystem: c.isSystem,
          productCount: c._count.products,
        }))}
        stores={stores}
        suppliers={suppliers}
        canWrite={ctx.permissions.has('product.write') || ctx.isSuperAdmin}
        defaultStoreId={ctx.isSuperAdmin ? '' : (ctx.storeIds?.[0] ?? '')}
      />
    </div>
  )
}
