import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, '编码至少 2 位')
    .max(30)
    .regex(/^[A-Z0-9_]+$/, '编码只能用大写字母、数字和下划线'),
  name: z.string().trim().min(1, '请填写分类名称').max(50),
  direction: z.enum(['IN', 'OUT']),
  sortOrder: z.number().int().min(0).max(9999).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('finance.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const direction = url.searchParams.get('direction')
  const includeInactive = url.searchParams.get('all') === '1'

  const categories = await prisma.expenseCategory.findMany({
    where: {
      ...(direction === 'IN' || direction === 'OUT' ? { direction } : {}),
      ...(includeInactive ? {} : { isActive: true }),
    },
    orderBy: [{ direction: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
  })

  return NextResponse.json({
    categories: categories.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      direction: c.direction,
      sortOrder: c.sortOrder,
      isSystem: c.isSystem,
      isActive: c.isActive,
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('finance.write')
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

  const dup = await prisma.expenseCategory.findUnique({ where: { code: data.code } })
  if (dup) {
    return NextResponse.json({ error: `分类编码 ${data.code} 已存在` }, { status: 409 })
  }

  const created = await prisma.expenseCategory.create({
    data: {
      code: data.code,
      name: data.name,
      direction: data.direction,
      sortOrder: data.sortOrder ?? 100,
      isSystem: false,
      isActive: true,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'EXPENSE_CATEGORY_CREATED',
    module: '财务',
    targetType: 'expense_category',
    targetId: created.id,
    detail: { code: created.code, name: created.name, direction: created.direction },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: created.id }, { status: 201 })
}
