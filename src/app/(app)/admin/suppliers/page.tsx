import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { SuppliersManager } from './suppliers-manager'

export const dynamic = 'force-dynamic'

export default async function SuppliersPage() {
  const ctx = await requirePageAuth('purchase.read')

  const [stores, suppliers] = await Promise.all([
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.supplier.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      include: { store: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="供应商"
        description={<>
          采购供应商档案。供应商按门店归属，仅可见授权门店的供应商。
        </>}
      />
      <SuppliersManager
        stores={stores}
        initialSuppliers={suppliers.map((s) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          contactPerson: s.contactPerson,
          phone: s.phone,
          address: s.address,
          bankAccount: s.bankAccount,
          status: s.status,
          storeId: s.storeId,
          storeName: s.store.name,
          notes: s.notes,
        }))}
        canWrite={ctx.permissions.has('purchase.write') || ctx.isSuperAdmin}
        defaultStoreId={ctx.isSuperAdmin ? stores[0]?.id ?? '' : (ctx.storeIds?.[0] ?? '')}
      />
    </div>
  )
}
