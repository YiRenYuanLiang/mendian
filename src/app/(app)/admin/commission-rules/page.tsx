import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { CommissionRulesManager } from './commission-rules-manager'

export const dynamic = 'force-dynamic'

export default async function CommissionRulesPage() {
  const ctx = await requirePageAuth('commission.write')

  const [stores, employees] = await Promise.all([
    prisma.store.findMany({
      where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.employee.findMany({
      where: {
        status: 'ACTIVE',
        ...(ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } }),
      },
      select: { id: true, name: true, storeId: true },
      orderBy: { name: 'asc' },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="提成规则"
        description={<>
          按「业务类型 + 门店 + 员工」配置，优先级为员工+门店 &gt; 员工 &gt; 门店 &gt; 全局。
          计提方式与数值不可修改，调整时新建版本，历史提成按规则快照计算不受影响。
        </>}
      />
      <CommissionRulesManager stores={stores} employees={employees} />
    </div>
  )
}
