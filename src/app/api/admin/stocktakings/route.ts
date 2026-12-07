import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { assertStoreAccess } from '@/lib/archive-utils'
import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { nextDocNo } from '@/lib/inventory'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  storeId: z.string().uuid('请选择门店'),
  takingDate: z.string().min(1, '请选择盘点日期'),
  notes: z.string().trim().max(500).optional(),
})

export async function GET() {
  const auth = await requireApiAuth('inventory.read')
  if (!auth.ok) return auth.response

  const where: Record<string, unknown> = { ...storeScopeFilter(auth.ctx) }
  const rows = await prisma.stocktakingRecord.findMany({
    where: where as never,
    include: {
      store: { select: { name: true } },
      _count: { select: { items: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })

  return NextResponse.json({
    records: rows.map((r) => ({
      id: r.id,
      recordNo: r.recordNo,
      storeId: r.storeId,
      storeName: r.store.name,
      status: r.status,
      takingDate: r.takingDate.toISOString().slice(0, 10),
      itemCount: r._count.items,
      notes: r.notes,
      confirmedAt: r.confirmedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    })),
  })
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('inventory.write')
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
    return NextResponse.json({ error: '无权在该门店创建盘点单' }, { status: 403 })
  }
  const takingDate = new Date(data.takingDate)
  if (Number.isNaN(takingDate.getTime())) {
    return NextResponse.json({ error: '盘点日期格式错误' }, { status: 400 })
  }

  let recordId = ''
  let recordNo = ''
  try {
    await prisma.$transaction(async (tx) => {
      recordNo = await nextDocNo(tx, 'PD')

      // 快照当前门店所有库存的账面数量与平均成本
      const invs = await tx.inventory.findMany({
        where: { storeId: data.storeId, quantity: { gt: 0 } },
      })
      const record = await tx.stocktakingRecord.create({
        data: {
          recordNo,
          storeId: data.storeId,
          status: 'DRAFT',
          takingDate,
          notes: data.notes || null,
          createdBy: auth.ctx.username,
          items: {
            create: invs.map((inv) => ({
              productId: inv.productId,
              systemQty: inv.quantity,
              actualQty: inv.quantity,
              difference: 0,
              unitCost: inv.avgCost.toString(),
            })),
          },
        },
      })
      recordId = record.id
    })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : '创建盘点单失败' }, { status: 500 })
  }

  await writeAudit({
    userId: auth.ctx.userId,
    username: auth.ctx.username,
    action: 'STOCKTAKING_CREATED',
    module: '库存',
    targetType: 'stocktaking_record',
    targetId: recordId,
    detail: { recordNo, storeId: data.storeId },
    ip: getClientIp(request.headers),
    userAgent: request.headers.get('user-agent'),
  })

  return NextResponse.json({ ok: true, id: recordId, recordNo }, { status: 201 })
}
