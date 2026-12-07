import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  name: z.string().trim().min(1, '请填写客户姓名').max(50),
  phone: z.string().trim().max(30).optional(),
  source: z.string().trim().max(50).optional(),
  notes: z.string().trim().max(300).optional(),
})

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth('sale.read')
  if (!auth.ok) return auth.response

  const url = new URL(request.url)
  const keyword = url.searchParams.get('keyword')?.trim()
  const storeId = url.searchParams.get('storeId')

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  if (storeId) {
    if (!assertStoreAccess(auth.ctx.storeIds, storeId)) {
      return NextResponse.json({ error: '无权查看该门店' }, { status: 403 })
    }
    where.storeId = storeId
  }
  if (keyword) {
    where.OR = [
      { name: { contains: keyword, mode: 'insensitive' } },
      { phone: { contains: keyword } },
    ]
  }

  const customers = await prisma.customer.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      _count: { select: { orders: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })

  return NextResponse.json({
    customers: customers.map((c) => ({
      id: c.id,
      storeId: c.storeId,
      storeName: c.store.name,
      name: c.name,
      phone: c.phone,
      source: c.source,
      notes: c.notes,
      orderCount: c._count.orders,
      createdAt: c.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('sale.write')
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

  if (!assertStoreAccess(auth.ctx.storeIds, data.storeId)) {
    return NextResponse.json({ error: '无权在该门店建档' }, { status: 403 })
  }

  const customer = await prisma.customer.create({
    data: {
      storeId: data.storeId,
      name: data.name,
      phone: data.phone || null,
      source: data.source || null,
      notes: data.notes || null,
      createdBy: auth.ctx.username,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'CUSTOMER_CREATED',
    module: '销售',
    targetType: 'customer',
    targetId: customer.id,
    detail: { storeId: data.storeId, name: data.name },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: customer.id }, { status: 201 })
}
