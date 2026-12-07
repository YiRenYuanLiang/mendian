import { PageHeader } from '@/components/page-header'
import { ClaimsManager } from '@/components/claims-manager'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export default async function ReceivablesPage() {
  const ctx = await requirePageAuth('finance.read')
  const storeWhere = ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } }

  const [stores, accounts, customers] = await Promise.all([
    prisma.store.findMany({
      where: ctx.isSuperAdmin ? {} : { id: { in: ctx.storeIds ?? [] } },
      select: { id: true, name: true },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.financeAccount.findMany({
      where: { ...storeWhere, status: 'ACTIVE' } as never,
      select: { id: true, storeId: true, name: true, balance: true },
      orderBy: { name: 'asc' },
    }),
    prisma.customer.findMany({
      where: storeWhere as never,
      select: { id: true, name: true, storeId: true, phone: true },
      orderBy: { name: 'asc' },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="应收管理"
        description={<>
          客户欠款登记与收款核销。收款会写入财务流水并更新资金账户余额；单据金额不可直接修改，
          已有收款的单据不能取消。
        </>}
      />
      <ClaimsManager
        kind="RECEIVABLE"
        stores={stores}
        accounts={accounts.map((a) => ({
          id: a.id,
          storeId: a.storeId,
          storeName: '',
          name: a.name,
          balance: a.balance.toFixed(2),
        }))}
        parties={customers}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('finance.write')}
      />
    </div>
  )
}
