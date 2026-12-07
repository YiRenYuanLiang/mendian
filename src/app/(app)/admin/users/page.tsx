import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { UsersManager } from './users-manager'

export const dynamic = 'force-dynamic'

export default async function UsersPage() {
  const ctx = await requirePageAuth('user.read')

  const [users, roles, stores] = await Promise.all([
    prisma.user.findMany({
      select: {
        id: true,
        username: true,
        displayName: true,
        phone: true,
        status: true,
        mustChangePassword: true,
        lastLoginAt: true,
        userRoles: { include: { role: { select: { id: true, name: true, code: true } } } },
        storeAccess: { include: { store: { select: { id: true, name: true } } } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.role.findMany({ select: { id: true, name: true, code: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } }),
  ])

  const serialized = users.map((u) => ({
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    phone: u.phone,
    status: u.status,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    roles: u.userRoles.map((ur) => ({ id: ur.role.id, name: ur.role.name, code: ur.role.code })),
    stores: u.storeAccess.map((sa) => ({ id: sa.store.id, name: sa.store.name })),
  }))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">用户管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">创建账号、分配角色与门店数据范围、启停账号</p>
      </div>
      <UsersManager
        initialUsers={serialized}
        roles={roles}
        stores={stores}
        currentUserId={ctx.userId}
      />
    </div>
  )
}
