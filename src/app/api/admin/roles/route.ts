import { NextResponse } from 'next/server'

import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

/** 角色列表（含权限点）。 */
export async function GET() {
  const auth = await requireApiAuth('role.read')
  if (!auth.ok) return auth.response

  const roles = await prisma.role.findMany({
    include: {
      rolePermissions: { include: { permission: true } },
      _count: { select: { userRoles: true } },
    },
    orderBy: { sortOrder: 'asc' },
  })

  return NextResponse.json({
    roles: roles.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.userRoles,
      permissions: r.rolePermissions.map((rp) => ({
        code: rp.permission.code,
        name: rp.permission.name,
        module: rp.permission.module,
      })),
    })),
  })
}
