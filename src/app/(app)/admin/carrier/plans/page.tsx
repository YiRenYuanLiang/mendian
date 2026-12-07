import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { PlansManager } from './plans-manager'

export const dynamic = 'force-dynamic'

export default async function CarrierPlansPage() {
  const ctx = await requirePageAuth('carrier.read')

  const carriers = await prisma.carrier.findMany({
    where: { isActive: true },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="套餐字典"
        description={
          <>
            维护各运营商的常用套餐。登记业务时选中套餐会自动带出月费与合约月数，减少手输。
          </>
        }
      />
      <PlansManager
        carriers={carriers}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('carrier.write')}
      />
    </div>
  )
}
