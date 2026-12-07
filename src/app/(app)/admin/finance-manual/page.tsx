import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { FinanceManualManager } from './finance-manual-manager'

export const dynamic = 'force-dynamic'

export default async function FinanceManualPage() {
  const ctx = await requirePageAuth('finance.write')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="日常收支"
        description={<>
          登记门店日常收入、支出与账户间转账。提交后立即生成只增流水并更新账户余额；支出必须选择费用分类，
          账户余额不足时会被拒绝，保证账面不会出现无来源的负数。
        </>}
      />
      <FinanceManualManager stores={stores} />
    </div>
  )
}
