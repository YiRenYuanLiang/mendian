import { PageHeader } from '@/components/page-header'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { EmployeesManager } from './employees-manager'

export const dynamic = 'force-dynamic'

export default async function EmployeesPage() {
  const ctx = await requirePageAuth('employee.read')

  const [stores, users, employees] = await Promise.all([
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.user.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, username: true, displayName: true },
      orderBy: { displayName: 'asc' },
    }),
    prisma.employee.findMany({
      where: ctx.isSuperAdmin ? {} : { storeId: { in: ctx.storeIds ?? [] } },
      include: {
        store: { select: { name: true } },
        user: { select: { username: true, status: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="员工档案"
        description={<>
          管理员工人事档案与岗位。可关联登录账号；员工离职时自动停用其账号。
        </>}
      />
      <EmployeesManager
        stores={stores}
        users={users}
        initialEmployees={employees.map((e) => ({
          id: e.id,
          employeeNo: e.employeeNo,
          name: e.name,
          storeId: e.storeId,
          storeName: e.store.name,
          userId: e.userId,
          username: e.user?.username ?? null,
          accountStatus: e.user?.status ?? null,
          position: e.position,
          phone: e.phone,
          email: e.email,
          hireDate: e.hireDate?.toISOString().slice(0, 10) ?? null,
          status: e.status,
          notes: e.notes,
        }))}
        canWrite={ctx.permissions.has('employee.write') || ctx.isSuperAdmin}
        defaultStoreId={ctx.isSuperAdmin ? stores[0]?.id ?? '' : (ctx.storeIds?.[0] ?? '')}
      />
    </div>
  )
}
