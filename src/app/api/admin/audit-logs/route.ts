import { NextRequest, NextResponse } from 'next/server'

import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

/** 操作日志查询。支持按动作、模块、用户、日期过滤。 */
export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('audit.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const action = url.searchParams.get('action')
  const moduleFilter = url.searchParams.get('module')
  const username = url.searchParams.get('username')
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 50))

  const where: Record<string, unknown> = {}
  // 【门店隔离】非超管可见范围 = 授权门店的经营日志 + 自己产生的全局日志
  // （storeId 为 null 的历史日志/登录等，回退到仅本人可见，避免越权泄露）。
  if (!auth.ctx.isSuperAdmin) {
    const storeScope = storeScopeFilter(auth.ctx)
    where.OR = [
      ...(storeScope.storeId ? [storeScope] : []),
      { storeId: null, userId: auth.ctx.userId },
    ]
  }
  if (action) where.action = action
  if (moduleFilter) where.module = moduleFilter
  if (username) where.username = { contains: username, mode: 'insensitive' }
  if (from || to) {
    const createdAt: Record<string, Date> = {}
    if (from) createdAt.gte = new Date(from)
    if (to) createdAt.lte = new Date(to)
    where.createdAt = createdAt
  }

  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where: where as never,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.auditLog.count({ where: where as never }),
  ])

  return NextResponse.json({ logs, total, page, pageSize })
}
