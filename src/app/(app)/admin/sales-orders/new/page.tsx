import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { CashierForm } from './cashier-form'

export const dynamic = 'force-dynamic'

export default async function NewSalesOrderPage() {
  const ctx = await requirePageAuth('sale.write')

  const stores = await prisma.store.findMany({
    where: {
      status: 'ACTIVE',
      ...(ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } }),
    },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="销售开单"
        description={<>
          开单即完成：校验库存 → 锁定设备 → 扣减库存 → 收款入账 → 生成财务流水与提成，全程同一事务，失败自动回滚。
        </>}
      />
      <CashierForm
        stores={stores}
        minDiscountRate={
          ctx.isSuperAdmin ? null : ctx.roleCodes.includes('STORE_MANAGER') ? '0.80' : '0.90'
        }
      />
    </div>
  )
}
