import { PageHeader } from '@/components/page-header'
import { ClaimsManager } from '@/components/claims-manager'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export default async function PayablesPage() {
  const ctx = await requirePageAuth('finance.read')
  const storeWhere = ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } }

  const [stores, accounts, suppliers] = await Promise.all([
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
    prisma.supplier.findMany({
      where: storeWhere as never,
      select: { id: true, name: true, storeId: true, phone: true },
      orderBy: { name: 'asc' },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="应付管理"
        description={<>
          欠供应商或其他方的款项登记与付款核销。付款会写入财务流水并扣减资金账户余额（余额不足会被拒绝）；
          单据金额不可直接修改，已付款的单据不能取消。
        </>}
      />
      <ClaimsManager
        kind="PAYABLE"
        stores={stores}
        accounts={accounts.map((a) => ({
          id: a.id,
          storeId: a.storeId,
          storeName: '',
          name: a.name,
          balance: a.balance.toFixed(2),
        }))}
        parties={suppliers}
        canWrite={ctx.isSuperAdmin || ctx.permissions.has('finance.write')}
      />
    </div>
  )
}
