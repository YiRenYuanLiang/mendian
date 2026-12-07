import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { NextResponse } from 'next/server'
import { cache } from 'react'

import { prisma } from '@/lib/db'
import { hashToken, readSessionToken, SESSION_COOKIE } from '@/lib/session'

/** 拥有全部权限、可访问全部门店的角色码。 */
export const SUPER_ADMIN_CODES = ['BOSS', 'SYS_ADMIN'] as const

export type AuthContext = {
  userId: string
  username: string
  displayName: string
  mustChangePassword: boolean
  roleCodes: string[]
  roleNames: string[]
  permissions: Set<string>
  storeIds: string[] | null // null 表示全门店
  isSuperAdmin: boolean
}

/**
 * 权威加载当前用户权限上下文：会话 → 用户 → 角色 → 权限 → 门店范围。
 *
 * 【性能修复】用 React cache() 按请求记忆化：同一请求内页面布局 + 多个
 * 服务端组件/接口封装重复调用 getAuthContext 时，只执行一次数据库查询
 * （原本每次约 4 次查询，页面渲染可能重复十几二十次）。
 * cache 的生命周期绑定单次请求，不会跨请求共享，改角色/改密后下一次
 * 请求自然拿到最新权限，无一致性风险。
 */
export const getAuthContext = cache(async (): Promise<AuthContext | null> => {
  const token = await readSessionToken()
  if (!token) return null

  const hash = hashToken(token)
  const session = await prisma.session.findUnique({
    where: { tokenHash: hash },
    include: { user: true },
  })

  if (!session || session.revokedAt || session.expiresAt <= new Date()) return null
  if (session.user.status !== 'ACTIVE') return null

  const user = session.user

  const [userRoles, storeAccess] = await Promise.all([
    prisma.userRole.findMany({
      where: { userId: user.id },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    }),
    prisma.userStoreAccess.findMany({
      where: { userId: user.id },
      select: { storeId: true },
    }),
  ])

  const roleCodes = userRoles.map((ur) => ur.role.code)
  const isSuperAdmin = roleCodes.some((code) =>
    (SUPER_ADMIN_CODES as readonly string[]).includes(code),
  )

  const permissions = new Set<string>()
  for (const ur of userRoles) {
    for (const rp of ur.role.rolePermissions) {
      permissions.add(rp.permission.code)
    }
  }

  const storeIds = isSuperAdmin ? null : storeAccess.map((sa) => sa.storeId)

  return {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    mustChangePassword: user.mustChangePassword,
    roleCodes,
    roleNames: userRoles.map((ur) => ur.role.name),
    permissions,
    storeIds,
    isSuperAdmin,
  }
})

/** 检查权限：超级管理员或通过角色获得指定权限。 */
export function hasPermission(ctx: AuthContext, code: string): boolean {
  return ctx.isSuperAdmin || ctx.permissions.has(code)
}

/** 检查门店数据范围。 */
export function canAccessStore(ctx: AuthContext, storeId: string): boolean {
  if (ctx.isSuperAdmin) return true
  return ctx.storeIds?.includes(storeId) ?? false
}

/**
 * 服务端页面守卫：未登录跳转登录页，无权限显示提示。
 * 用法：const ctx = await requirePageAuth(requirePermissionCode?)
 */
export async function requirePageAuth(permissionCode?: string): Promise<AuthContext> {
  const ctx = await getAuthContext()
  if (!ctx) redirect('/login')
  if (permissionCode && !hasPermission(ctx, permissionCode)) {
    redirect('/forbidden')
  }
  return ctx
}

/** API Route 守卫：返回 401/403 响应或上下文。 */
export async function requireApiAuth(permissionCode?: string): Promise<
  { ok: true; ctx: AuthContext } | { ok: false; response: NextResponse }
> {
  const ctx = await getAuthContext()
  if (!ctx) {
    return {
      ok: false,
      response: NextResponse.json({ error: '未登录' }, { status: 401 }),
    }
  }
  if (permissionCode && !hasPermission(ctx, permissionCode)) {
    return {
      ok: false,
      response: NextResponse.json({ error: '无权限' }, { status: 403 }),
    }
  }
  return { ok: true, ctx }
}

/** 构造门店过滤条件：超级管理员不过滤，其他用户限制在授权门店内。 */
export function storeScopeFilter(ctx: AuthContext): { storeId?: { in: string[] } } {
  if (ctx.isSuperAdmin || ctx.storeIds === null) return {}
  return { storeId: { in: ctx.storeIds } }
}

/** 登出：撤销当前会话并清除 Cookie。 */
export async function logoutCurrentSession() {
  const token = await readSessionToken()
  if (token) {
    const hash = hashToken(token)
    await prisma.session.updateMany({
      where: { tokenHash: hash, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  }
  const cookieStore = await cookies()
  cookieStore.delete(SESSION_COOKIE)
}
