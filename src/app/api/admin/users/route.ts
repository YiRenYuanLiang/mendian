import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, SUPER_ADMIN_CODES } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { hashPassword, validatePasswordStrength } from '@/lib/password'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  username: z.string().trim().min(2, '账号至少 2 位').max(50),
  password: z.string().min(8),
  displayName: z.string().trim().min(1, '请输入姓名').max(50),
  phone: z.string().trim().max(20).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  roleIds: z.array(z.string()).optional(),
  storeIds: z.array(z.string()).optional(),
})

/** 查询用户列表。非超级管理员只能看到自己授权门店的用户（简化版：仅超管可见完整列表）。 */
export async function GET() {
  const auth = await requireApiAuth('user.read')
  if (!auth.ok) return auth.response

  const users = await prisma.user.findMany({
    select: {
      id: true,
      username: true,
      displayName: true,
      phone: true,
      email: true,
      status: true,
      mustChangePassword: true,
      lastLoginAt: true,
      createdAt: true,
      userRoles: {
        include: { role: { select: { code: true, name: true } } },
      },
      storeAccess: {
        include: { store: { select: { code: true, name: true } } },
      },
    },
    orderBy: { createdAt: 'asc' },
  })

  return NextResponse.json({ users })
}

/** 创建用户。 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('user.write')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }

  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }
  const data = parsed.data

  const strength = validatePasswordStrength(data.password)
  if (!strength.ok) {
    return NextResponse.json({ error: strength.message }, { status: 400 })
  }

  const exists = await prisma.user.findUnique({ where: { username: data.username } })
  if (exists) {
    return NextResponse.json({ error: '账号已存在' }, { status: 409 })
  }

  // 校验角色与门店 ID 有效性
  const [roles, stores] = await Promise.all([
    data.roleIds?.length
      ? prisma.role.findMany({ where: { id: { in: data.roleIds } }, select: { id: true, code: true } })
      : Promise.resolve([]),
    data.storeIds?.length
      ? prisma.store.findMany({ where: { id: { in: data.storeIds } }, select: { id: true } })
      : Promise.resolve([]),
  ])
  if (roles.length !== (data.roleIds?.length ?? 0)) {
    return NextResponse.json({ error: '存在无效角色' }, { status: 400 })
  }
  if (stores.length !== (data.storeIds?.length ?? 0)) {
    return NextResponse.json({ error: '存在无效门店' }, { status: 400 })
  }

  // 【安全修复】提权防护：只有超级管理员能授予超管角色（BOSS/SYS_ADMIN）。
  // 否则任何持有 user.write 的管理员都能创建超管账号，进而掌控整个系统。
  if (
    !auth.ctx.isSuperAdmin &&
    roles.some((r) => (SUPER_ADMIN_CODES as readonly string[]).includes(r.code))
  ) {
    return NextResponse.json({ error: '无权授予超级管理员角色' }, { status: 403 })
  }
  // 非超管不能给账号授予超出自身范围的门店
  if (!auth.ctx.isSuperAdmin && data.storeIds?.length) {
    const allowed = new Set(auth.ctx.storeIds ?? [])
    if (data.storeIds.some((sid) => !allowed.has(sid))) {
      return NextResponse.json({ error: '不能授予超出自身范围的门店' }, { status: 403 })
    }
  }

  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        username: data.username,
        passwordHash: await hashPassword(data.password),
        displayName: data.displayName,
        phone: data.phone || null,
        email: data.email || null,
        mustChangePassword: true,
      },
    })
    if (roles.length) {
      await tx.userRole.createMany({
        data: roles.map((r) => ({ userId: u.id, roleId: r.id })),
      })
    }
    if (stores.length) {
      await tx.userStoreAccess.createMany({
        data: stores.map((s) => ({ userId: u.id, storeId: s.id })),
      })
    }
    return u
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'USER_CREATED',
    module: '权限',
    targetType: 'user',
    targetId: user.id,
    detail: { username: user.username, displayName: user.displayName },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, userId: user.id }, { status: 201 })
}
