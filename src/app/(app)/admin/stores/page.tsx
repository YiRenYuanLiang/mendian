import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { StoresManager } from './stores-manager'

export const dynamic = 'force-dynamic'

export default async function StoresPage() {
  const ctx = await requirePageAuth('store.read')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    include: { manager: { select: { id: true, displayName: true } } },
    orderBy: { sortOrder: 'asc' },
  })
  const allUsers = await prisma.user.findMany({
    select: { id: true, displayName: true, username: true },
    orderBy: { displayName: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="门店管理"
        description={<>
          门店档案与负责人设置。新增门店默认营业中；普通员工需在「用户管理」中授权门店后才可见。
        </>}
      />
      <StoresManager
        stores={stores.map((s) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          shortName: s.shortName,
          type: s.type,
          status: s.status,
          phone: s.phone,
          address: s.address,
          managerId: s.managerId,
          managerName: s.manager?.displayName ?? null,
        }))}
        users={allUsers}
        canEdit={ctx.isSuperAdmin}
      />
    </div>
  )
}
