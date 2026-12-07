import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { SalesReportView } from './sales-report-view'

export const dynamic = 'force-dynamic'

export default async function SalesReportPage() {
  const ctx = await requirePageAuth('report.view')

  const stores = await prisma.store.findMany({
    where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
    select: { id: true, name: true },
    orderBy: { sortOrder: 'asc' },
  })

  return (
    <div className="space-y-6">
      <PageHeader
        title="销售报表"
        description={<>
          净销售额已扣退货；订单排除作废单。含趋势、门店、品类、商品、支付方式与销售员多维汇总，可导出 CSV。
        </>}
      />
      <SalesReportView stores={stores} />
    </div>
  )
}
