import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'

import { ExpenseCategoriesManager } from './expense-categories-manager'

export const dynamic = 'force-dynamic'

export default async function ExpenseCategoriesPage() {
  const ctx = await requirePageAuth('finance.read')

  return (
    <div className="space-y-6">
      <PageHeader
        title="费用分类"
        description={<>
          日常收支登记时使用的分类字典，两店共用。编码与方向创建后不可修改（历史流水已引用），
          只能改名称、排序与启用状态。
        </>}
      />
      <ExpenseCategoriesManager
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('finance.write')}
      />
    </div>
  )
}
