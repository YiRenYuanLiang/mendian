import { PageHeader } from '@/components/page-header'
import { ShieldCheck } from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { requirePageAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export default async function RolesPage() {
  await requirePageAuth('role.read')

  const roles = await prisma.role.findMany({
    include: {
      rolePermissions: { include: { permission: true } },
      _count: { select: { userRoles: true } },
    },
    orderBy: { sortOrder: 'asc' },
  })

  // 按模块分组权限
  const groupPermissions = (perms: { module: string; name: string }[]) => {
    const groups = new Map<string, string[]>()
    for (const p of perms) {
      const list = groups.get(p.module) ?? []
      list.push(p.name)
      groups.set(p.module, list)
    }
    return groups
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="角色权限"
        description={<>
          系统内置角色及其功能权限。超级管理员（老板/系统管理员）自动拥有全部权限。
        </>}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {roles.map((role) => {
          const groups = groupPermissions(
            role.rolePermissions.map((rp) => ({
              module: rp.permission.module,
              name: rp.permission.name,
            })),
          )
          return (
            <Card key={role.id}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    {role.name}
                  </CardTitle>
                  <span className="text-xs text-muted-foreground">{role._count.userRoles} 人</span>
                </div>
                <p className="text-sm text-muted-foreground">{role.description}</p>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {Array.from(groups.entries()).map(([module, names]) => (
                    <div key={module}>
                      <p className="text-xs font-medium text-muted-foreground">{module}</p>
                      <p className="mt-0.5 text-sm">{names.join('、')}</p>
                    </div>
                  ))}
                  {role.isSystem && (
                    <p className="pt-2 text-xs text-muted-foreground">系统内置角色，权限不可修改</p>
                  )}
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
