import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { CommissionRecordsManager } from './commission-records-manager'

export const dynamic = 'force-dynamic'

export default async function CommissionRecordsPage() {
  const ctx = await requirePageAuth('commission.read')

  const employees = await prisma.employee.findMany({
    where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="提成记录"
        description={<>
          提成随销售单自动生成并保存规则快照。退货会自动冲减或作废对应记录，实际发放按期间汇总。
        </>}
      />
      <CommissionRecordsManager
        employees={employees}
        canSettle={ctx.isSuperAdmin || ctx.permissions.has('commission.write')}
      />
    </div>
  )
}
