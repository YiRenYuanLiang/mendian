import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { KnowledgeManager } from './knowledge-manager'

export const dynamic = 'force-dynamic'

export default async function KnowledgePage() {
  const ctx = await requirePageAuth('knowledge.read')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin || ctx.storeIds === null ? {} : { id: { in: ctx.storeIds } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="企业知识库"
        description={<>
          把经过审核的问题解决方案沉淀为企业知识。已发布文章两店共享；草稿与待审核仅作者与管理者可见。
        </>}
      />
      <KnowledgeManager
        stores={stores}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('knowledge.write')}
        canReview={ctx.isSuperAdmin || ctx.permissions.has('knowledge.review')}
        currentUserId={ctx.userId}
      />
    </div>
  )
}
