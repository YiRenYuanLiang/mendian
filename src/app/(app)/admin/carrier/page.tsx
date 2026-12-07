import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { CarrierManager } from './carrier-manager'

export const dynamic = 'force-dynamic'

export default async function CarrierPage() {
  const ctx = await requirePageAuth('carrier.read')

  const storeScope = ctx.isSuperAdmin || ctx.storeIds === null ? {} : { id: { in: ctx.storeIds } }

  const [stores, employees, carriers, plans] = await Promise.all([
    prisma.store.findMany({
      where: { ...storeScope, status: 'ACTIVE' },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.employee.findMany({
      where: {
        status: 'ACTIVE',
        ...(ctx.isSuperAdmin || ctx.storeIds === null ? {} : { storeId: { in: ctx.storeIds } }),
      },
      select: { id: true, name: true, storeId: true },
      orderBy: { name: 'asc' },
    }),
    prisma.carrier.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.carrierPlan.findMany({
      where: { isActive: true },
      select: {
        id: true,
        carrierId: true,
        type: true,
        name: true,
        monthlyFee: true,
        contractMonths: true,
      },
      orderBy: { name: 'asc' },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="运营商业务"
        description={
          <>
            号卡套餐、合约机、宽带、话费充值统一登记。已完成业务自动入账、计提提成并生成返利台账。
          </>
        }
      />
      <CarrierManager
        stores={stores}
        employees={employees}
        carriers={carriers}
        plans={plans.map((p) => ({
          ...p,
          monthlyFee: p.monthlyFee.toFixed(2),
        }))}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('carrier.write')}
        canRebate={ctx.isSuperAdmin || ctx.permissions.has('carrier.rebate')}
      />
    </div>
  )
}
