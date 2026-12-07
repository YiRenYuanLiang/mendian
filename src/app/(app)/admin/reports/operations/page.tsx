import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { OperationsReportView } from './operations-report-view'

export const dynamic = 'force-dynamic'

export default async function OperationsReportPage() {
  const ctx = await requirePageAuth('report.view')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin || ctx.storeIds === null ? {} : { id: { in: ctx.storeIds } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="日志与问题统计"
        description={<>
          工作日志提交情况、问题解决率与超期情况、知识库沉淀情况。
        </>}
      />
      <OperationsReportView stores={stores} />
    </div>
  )
}
