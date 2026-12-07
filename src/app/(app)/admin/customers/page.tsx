import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { CustomersManager } from './customers-manager'

export const dynamic = 'force-dynamic'

export default async function CustomersPage() {
  const ctx = await requirePageAuth('sale.read')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="客户档案"
        description={<>
          按最小必要原则记录客户姓名与联系方式。完整客户跟进、售后与投诉管理在第二期扩展。
        </>}
      />
      <CustomersManager
        stores={stores}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('sale.write')}
      />
    </div>
  )
}
