import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { RebatesManager } from './rebates-manager'

export const dynamic = 'force-dynamic'

export default async function CarrierRebatesPage() {
  const ctx = await requirePageAuth('carrier.read')

  const scoped = ctx.isSuperAdmin || ctx.storeIds === null

  const [stores, carriers, accounts] = await Promise.all([
    prisma.store.findMany({
      where: { status: 'ACTIVE', ...(scoped ? {} : { id: { in: ctx.storeIds ?? [] } }) },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.carrier.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.financeAccount.findMany({
      where: { status: 'ACTIVE', ...(scoped ? {} : { storeId: { in: ctx.storeIds ?? [] } }) },
      select: { id: true, name: true, storeId: true },
      orderBy: { name: 'asc' },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="返利台账"
        description={
          <>
            运营商返利按业务逐笔登记，到账后核销并自动写入财务流水。支持部分到账，逾期未收会标红提醒。
          </>
        }
      />
      <RebatesManager
        stores={stores}
        carriers={carriers}
        accounts={accounts}
        canReceive={ctx.isSuperAdmin || ctx.permissions.has('carrier.rebate')}
      />
    </div>
  )
}
