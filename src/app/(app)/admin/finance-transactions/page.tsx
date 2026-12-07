import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { FinanceTransactionsManager } from './finance-transactions-manager'

export const dynamic = 'force-dynamic'

export default async function FinanceTransactionsPage() {
  const ctx = await requirePageAuth('finance.read')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="收支流水"
        description={<>
          全部资金变动的只增账。每一笔都记录变动后余额、来源单据与操作人，数据库触发器禁止修改或删除。
        </>}
      />
      <FinanceTransactionsManager stores={stores} />
    </div>
  )
}
