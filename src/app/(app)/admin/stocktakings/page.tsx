import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { StocktakingsManager } from './stocktakings-manager'

export const dynamic = 'force-dynamic'

export default async function StocktakingsPage() {
  const ctx = await requirePageAuth('inventory.read')

  const [stores, records] = await Promise.all([
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.stocktakingRecord.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      include: {
        store: { select: { name: true } },
        _count: { select: { items: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="库存盘点"
        description={<>
          建单时快照账面库存，录入实盘数量后确认，系统按差异自动生成盘盈/盘亏流水。
        </>}
      />
      <StocktakingsManager
        stores={stores}
        initialRecords={records.map((r) => ({
          id: r.id,
          recordNo: r.recordNo,
          storeName: r.store.name,
          status: r.status,
          takingDate: r.takingDate.toISOString().slice(0, 10),
          itemCount: r._count.items,
        }))}
        canWrite={ctx.permissions.has('inventory.write') || ctx.isSuperAdmin}
        defaultStoreId={ctx.isSuperAdmin ? stores[0]?.id ?? '' : (ctx.storeIds?.[0] ?? '')}
      />
    </div>
  )
}
