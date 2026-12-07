import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { assertStoreAccess } from '@/lib/archive-utils'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  code: z.string().trim().min(1, '请输入供应商编码').max(30),
  name: z.string().trim().min(1, '请输入供应商名称').max(100),
  contactPerson: z.string().trim().max(50).optional(),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(200).optional(),
  bankAccount: z.string().trim().max(60).optional(),
  storeId: z.string().uuid(),
  notes: z.string().trim().max(500).optional(),
})

export async function GET() {
  const auth = await requireApiAuth('purchase.read')
  if (!auth.ok) return auth.response

  const suppliers = await prisma.supplier.findMany({
    where: storeScopeFilter(auth.ctx),
    include: { store: { select: { id: true, name: true, code: true } } },
    orderBy: [{ storeId: 'asc' }, { code: 'asc' }],
  })

  return NextResponse.json({
    suppliers: suppliers.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      contactPerson: s.contactPerson,
      phone: s.phone,
      address: s.address,
      bankAccount: s.bankAccount,
      status: s.status,
      storeId: s.storeId,
      storeName: s.store.name,
      notes: s.notes,
      createdAt: s.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('purchase.write')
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
    return NextResponse.json({ error: '无权在该门店创建供应商' }, { status: 403 })
  }
  const storeExists = await prisma.store.findUnique({ where: { id: data.storeId } })
  if (!storeExists || storeExists.status !== 'ACTIVE') {
    return NextResponse.json({ error: '门店不存在或已停用' }, { status: 400 })
  }

  const duplicate = await prisma.supplier.findUnique({ where: { code: data.code } })
  if (duplicate) {
    return NextResponse.json({ error: '供应商编码已存在' }, { status: 409 })
  }

  const supplier = await prisma.supplier.create({
    data: {
      code: data.code,
      name: data.name,
      contactPerson: data.contactPerson || null,
      phone: data.phone || null,
      address: data.address || null,
      bankAccount: data.bankAccount || null,
      storeId: data.storeId,
      notes: data.notes || null,
      createdBy: auth.ctx.username,
    },
  })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'SUPPLIER_CREATED',
    module: '采购',
    targetType: 'supplier',
    targetId: supplier.id,
    detail: { code: supplier.code, name: supplier.name, storeId: supplier.storeId },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: supplier.id }, { status: 201 })
}
