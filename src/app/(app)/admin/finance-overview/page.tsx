import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { FinanceOverviewManager } from './finance-overview-manager'

export const dynamic = 'force-dynamic'

export default async function FinanceOverviewPage() {
  const ctx = await requirePageAuth('finance.read')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="财务总览"
        description={<>
          资金账户余额、期间收支构成、费用分类占比与应收应付余额。数据全部来自只增流水实时汇总。
        </>}
      />
      <FinanceOverviewManager stores={stores} />
    </div>
  )
}
