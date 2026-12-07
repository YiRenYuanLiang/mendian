import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { RepairManager } from './repair-manager'

export const dynamic = 'force-dynamic'

export default async function RepairPage() {
  const ctx = await requirePageAuth('repair.read')

  // 超管或未限定门店时看全部；否则收窄到有权限的门店
  const scoped = ctx.isSuperAdmin || ctx.storeIds === null
  const storeIds = ctx.storeIds ?? []
  const storeScope = scoped ? {} : { id: { in: storeIds } }

  const [stores, employees, products] = await Promise.all([
    prisma.store.findMany({
      where: { ...storeScope, status: 'ACTIVE' },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.employee.findMany({
      where: { status: 'ACTIVE', ...(scoped ? {} : { storeId: { in: storeIds } }) },
      select: { id: true, name: true, storeId: true },
      orderBy: { name: 'asc' },
    }),
    // 配件候选：只取在库有货的商品，避免选到无库存的配件
    prisma.product.findMany({
      where: {
        status: 'ACTIVE',
        ...(scoped ? {} : { storeId: { in: storeIds } }),
        inventories: { some: { quantity: { gt: 0 } } },
      },
      select: {
        id: true,
        name: true,
        storeId: true,
        sku: true,
        salePrice: true,
        inventories: { select: { storeId: true, quantity: true } },
      },
      orderBy: { name: 'asc' },
      take: 500,
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="手机维修"
        description={
          <>
            接单后可以「一键结单」：一次填完师傅、用料和收款，直接完成出库、收款入账和提成计提；
            也可以按 接单 → 完工 → 取机 三段逐段流转。
          </>
        }
      />
      <RepairManager
        stores={stores}
        employees={employees}
        products={products.map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          storeId: p.storeId,
          salePrice: p.salePrice ? p.salePrice.toFixed(2) : '',
          stock: Object.fromEntries(p.inventories.map((i) => [i.storeId, i.quantity])),
        }))}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('repair.write')}
      />
    </div>
  )
}
