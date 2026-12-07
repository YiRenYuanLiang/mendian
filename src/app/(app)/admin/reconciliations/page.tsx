import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { ReconciliationsManager } from './reconciliations-manager'

export const dynamic = 'force-dynamic'

export default async function ReconciliationsPage() {
  const ctx = await requirePageAuth('finance.read')
  const storeWhere = ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } }

  const [stores, accounts] = await Promise.all([
    prisma.store.findMany({
      where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.financeAccount.findMany({
      where: { ...storeWhere, status: 'ACTIVE' } as never,
      select: { id: true, storeId: true, name: true, balance: true },
      orderBy: [{ storeId: 'asc' }, { name: 'asc' }],
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="收银对账"
        description={<>
          记录账户系统余额与实盘金额的差异。可选择按差异生成「对账调整」流水，使系统余额与实盘一致；
          对账单与调整流水都只增不改。
        </>}
      />
      <ReconciliationsManager
        stores={stores}
        accounts={accounts.map((a) => ({
          id: a.id,
          storeId: a.storeId,
          name: a.name,
          balance: a.balance.toFixed(2),
        }))}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('finance.write')}
      />
    </div>
  )
}
