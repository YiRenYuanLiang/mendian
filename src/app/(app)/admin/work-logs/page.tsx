import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { WorkLogsManager } from './work-logs-manager'

export const dynamic = 'force-dynamic'

export default async function WorkLogsPage() {
  const ctx = await requirePageAuth('worklog.write')

  const canReadOthers = ctx.isSuperAdmin || ctx.permissions.has('worklog.read')
  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin || ctx.storeIds === null ? {} : { id: { in: ctx.storeIds } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="工作日志"
        description={<>
          每人每天一份，可先存草稿再提交；已提交的日志不能修改或删除。提交后店长与老板可点评。
        </>}
      />
      <WorkLogsManager
        stores={stores}
        canReadOthers={canReadOthers}
        canReview={ctx.isSuperAdmin || ctx.permissions.has('worklog.review')}
        currentUserId={ctx.userId}
      />
    </div>
  )
}
