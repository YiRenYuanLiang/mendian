import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { EmployeeReportView } from './employee-report-view'

export const dynamic = 'force-dynamic'

export default async function EmployeeReportPage() {
  const ctx = await requirePageAuth('report.view')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="员工业绩"
        description={<>
          按销售员汇总净销售额、毛利、客单价与提成（待发 / 已发）。已冲销的提成不计入。
        </>}
      />
      <EmployeeReportView stores={stores} />
    </div>
  )
}
