import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { invalidIdResponse, isUuid } from '@/lib/params'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

const patchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  contactPerson: z.string().trim().max(50).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  address: z.string().trim().max(200).nullable().optional(),
  bankAccount: z.string().trim().max(60).nullable().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
})

export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireApiAuth('purchase.write')
  if (!auth.ok) return auth.response

  const { id } = await params
  if (!isUuid(id)) return invalidIdResponse()
  const existing = await prisma.supplier.findUnique({ where: { id } })
  if (!existing) return NextResponse.json({ error: '供应商不存在' }, { status: 404 })
  // 门店范围校验：不能修改其他门店的供应商
  if (!assertStoreAccess(auth.ctx.storeIds, existing.storeId)) {
    return NextResponse.json({ error: '无权修改该门店的供应商' }, { status: 403 })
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

  const supplier = await prisma.supplier.update({ where: { id }, data: parsed.data })

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: supplier.status === 'INACTIVE' ? 'SUPPLIER_DISABLED' : 'SUPPLIER_UPDATED',
    module: '采购',
    targetType: 'supplier',
    targetId: id,
    detail: parsed.data as Record<string, unknown>,
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true })
}
