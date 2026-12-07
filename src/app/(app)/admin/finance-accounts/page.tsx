import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { FinanceAccountsManager } from './finance-accounts-manager'

export const dynamic = 'force-dynamic'

export default async function FinanceAccountsPage() {
  const ctx = await requirePageAuth('finance.read')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="资金账户"
        description={<>
          账户余额只能通过流水变动（销售收款、退款、日常收支、应收应付核销、对账调整、期初余额），
          不支持直接改余额。停用账户前必须先结清余额。
        </>}
      />
      <FinanceAccountsManager stores={stores} canWrite={ctx.isSuperAdmin || ctx.permissions.has('finance.write')} />
    </div>
  )
}
