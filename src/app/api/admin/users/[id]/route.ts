import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, SUPER_ADMIN_CODES } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'
import { hashPassword } from '@/lib/password'
import { revokeAllUserSessions } from '@/lib/session'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

const patchSchema = z.object({
  displayName: z.string().trim().min(1).max(50).optional(),
  phone: z.string().trim().max(20).nullable().optional(),
  email: z.string().trim().email().nullable().optional(),
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  roleIds: z.array(z.string()).optional(),
  storeIds: z.array(z.string()).optional(),
  resetPassword: z.string().min(8).optional(),
})

/** 更新用户：资料、启停、角色、门店范围、重置密码。 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('user.write')
  if (!auth.ok) return auth.response

  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()
  const target = await prisma.user.findUnique({
    where: { id },
    include: { userRoles: { include: { role: { select: { code: true } } } } },
  })
  if (!target) {
    return NextResponse.json({ error: '用户不存在' }, { status: 404 })
  }

  // 【安全修复】提权防护：非超管不能修改/停用/重置超管账号，
  // 否则持有 user.write 的管理员可通过重置老板密码直接接管系统。
  const targetIsSuperAdmin = target.userRoles.some((ur) =>
    (SUPER_ADMIN_CODES as readonly string[]).includes(ur.role.code),
  )
  if (!auth.ctx.isSuperAdmin && targetIsSuperAdmin) {
    return NextResponse.json({ error: '无权修改超级管理员账号' }, { status: 403 })
  }

  // 保护：不能停用自己
  if (id === auth.ctx.userId && (await request.clone().json().catch(() => ({}))).status === 'DISABLED') {
    return NextResponse.json({ error: '不能停用自己的账号' }, { status: 400 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  // 【安全修复】非超管不能授予超管角色；也不能给自己加超管角色（自我提权）
  if (!auth.ctx.isSuperAdmin && data.roleIds?.length) {
    const roles = await prisma.role.findMany({
      where: { id: { in: data.roleIds } },
      select: { code: true },
    })
    if (roles.some((r) => (SUPER_ADMIN_CODES as readonly string[]).includes(r.code))) {
      return NextResponse.json({ error: '无权授予超级管理员角色' }, { status: 403 })
    }
  }
  // 非超管不能授予超出自身范围的门店
  if (!auth.ctx.isSuperAdmin && data.storeIds?.length) {
    const allowed = new Set(auth.ctx.storeIds ?? [])
    if (data.storeIds.some((sid) => !allowed.has(sid))) {
      return NextResponse.json({ error: '不能授予超出自身范围的门店' }, { status: 403 })
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: {
        ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        ...(data.email !== undefined ? { email: data.email } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.resetPassword !== undefined
          ? {
              passwordHash: await hashPassword(data.resetPassword),
              mustChangePassword: true,
              passwordChangedAt: new Date(),
            }
          : {}),
      },
    })
    if (data.roleIds !== undefined) {
      await tx.userRole.deleteMany({ where: { userId: id } })
      if (data.roleIds.length) {
        const roles = await tx.role.findMany({ where: { id: { in: data.roleIds } }, select: { id: true } })
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) })
      }
    }
    if (data.storeIds !== undefined) {
      await tx.userStoreAccess.deleteMany({ where: { userId: id } })
      if (data.storeIds.length) {
        const stores = await tx.store.findMany({ where: { id: { in: data.storeIds } }, select: { id: true } })
        await tx.userStoreAccess.createMany({
          data: stores.map((s) => ({ userId: id, storeId: s.id })),
        })
      }
    }
  })

  // 停用或改密后撤销会话
  if (data.status === 'DISABLED' || data.resetPassword) {
    await revokeAllUserSessions(id)
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: data.status === 'DISABLED' ? 'USER_DISABLED' : data.status === 'ACTIVE' ? 'USER_ENABLED' : 'USER_UPDATED',
    module: '权限',
    targetType: 'user',
    targetId: id,
    detail: {
      ...(data.roleIds !== undefined ? { roleIds: data.roleIds } : {}),
      ...(data.storeIds !== undefined ? { storeIds: data.storeIds } : {}),
      ...(data.resetPassword ? { passwordReset: true } : {}),
    },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
