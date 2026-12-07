import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { ProblemsManager } from './problems-manager'

export const dynamic = 'force-dynamic'

export default async function ProblemsPage() {
  const ctx = await requirePageAuth('problem.read')

  const [stores, users] = await Promise.all([
    prisma.store.findMany({
      where: ctx.isSuperAdmin || ctx.storeIds === null ? {} : { id: { in: ctx.storeIds } },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        ...(ctx.isSuperAdmin || ctx.storeIds === null
          ? {}
          : { storeAccess: { some: { storeId: { in: ctx.storeIds } } } }),
      },
      select: { id: true, displayName: true, username: true },
      orderBy: { displayName: 'asc' },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="问题处理中心"
        description={<>
          流程：提交 → 原因分析 → 指派负责人 → 处理 → 审核 → 归档。已归档的问题可一键转为知识库文章。
        </>}
      />
      <ProblemsManager
        stores={stores}
        users={users.map((u) => ({ id: u.id, name: u.displayName || u.username }))}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('problem.write')}
        canManage={ctx.isSuperAdmin || ctx.permissions.has('problem.manage')}
        currentUserId={ctx.userId}
      />
    </div>
  )
}
