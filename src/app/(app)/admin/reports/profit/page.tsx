import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { ProfitReportView } from './profit-report-view'

export const dynamic = 'force-dynamic'

export default async function ProfitReportPage() {
  const ctx = await requirePageAuth('report.view')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="利润分析"
        description={<>
          经营净利 = 毛利 + 其他收入 − 费用。费用取日常收支中登记的费用支出，按业务日期归集。管理口径，非会计利润。
        </>}
      />
      <ProfitReportView stores={stores} />
    </div>
  )
}
